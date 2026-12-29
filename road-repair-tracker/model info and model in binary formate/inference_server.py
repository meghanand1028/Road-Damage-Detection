"""
RDD2022 Road Damage Detection — ONNX Inference Server
Serves YOLOv5m, YOLOv7, and TPH-YOLOv5 (.onnx) models over HTTP/JSON
with exact preprocessing, postprocessing, NMS, and EXIF GPS extraction
matching frontendinfo.txt.

Run:
    python inference_server.py
Optional env vars:
    HOST=0.0.0.0 PORT=8000
"""

from __future__ import annotations

import base64
import email.parser
import email.policy
import io
import json
import os
import shutil
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse
from urllib.request import Request as UrlRequest, urlopen

import numpy as np
import onnxruntime as ort
from PIL import ExifTags, Image, ImageOps

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "frontend_models"
HF_BUCKET_ID = os.environ.get("HF_BUCKET_ID", "meghanand1028/onnx_model-bucket").strip().strip("/")
HF_TOKEN = os.environ.get("HF_TOKEN", "").strip()

MODEL_SPECS: Dict[str, Dict[str, Any]] = {
    "yolov5m": {
        "name": "YOLOv5m",
        "onnx_file": "yolov5m_rdd2022.onnx",
        "pt_file": "yolov5m_rdd2022.pt",
        "output_name": "output0",
        "output_shape": [1, 25200, 9],
        "size_mb": 80.0,
    },
    "yolov7": {
        "name": "YOLOv7",
        "onnx_file": "yolov7_rdd2022.onnx",
        "pt_file": "yolov7_rdd2022.pt",
        "output_name": "output",
        "output_shape": [1, 25200, 9],
        "size_mb": 139.3,
    },
    "tph_yolov5": {
        "name": "TPH-YOLOv5",
        "onnx_file": "tph_yolov5_rdd2022.onnx",
        "pt_file": "tph_yolov5_rdd2022.pt",
        "output_name": "output0",
        "output_shape": [1, 102000, 9],
        "size_mb": 82.2,
    },
}

CLASS_NAMES = [
    ("D00", "D00 Longitudinal Crack"),
    ("D10", "D10 Transverse Crack"),
    ("D20", "D20 Alligator Crack"),
    ("D40", "D40 Pothole"),
]

_SESSION_CACHE: Dict[str, ort.InferenceSession] = {}


def ensure_model_file(model_key: str) -> Path:
    onnx_file = MODEL_SPECS[model_key]["onnx_file"]
    model_path = MODELS_DIR / onnx_file
    if model_path.exists() and model_path.stat().st_size > 1024 * 1024:
        return model_path

    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    candidate_urls = [
        f"https://huggingface.co/buckets/{HF_BUCKET_ID}/resolve/{onnx_file}",
        f"https://huggingface.co/buckets/{HF_BUCKET_ID}/resolve/frontend_models/{onnx_file}",
    ]

    last_err: Optional[Exception] = None
    for url in candidate_urls:
        tmp_path = model_path.with_suffix(".onnx.part")
        try:
            headers = {"User-Agent": "CivicRoad-Inference/1.0"}
            if HF_TOKEN:
                headers["Authorization"] = f"Bearer {HF_TOKEN}"
            print(f"[RDD2022] Downloading {onnx_file} from {url} ...")
            req = UrlRequest(url, headers=headers)
            with urlopen(req, timeout=180) as resp, open(tmp_path, "wb") as out_file:
                shutil.copyfileobj(resp, out_file, length=1024 * 1024)
            if tmp_path.stat().st_size > 1024 * 1024:
                tmp_path.replace(model_path)
                print(f"[RDD2022] Cached {onnx_file} ({model_path.stat().st_size} bytes)")
                return model_path
            tmp_path.unlink(missing_ok=True)
        except Exception as exc:
            last_err = exc
            tmp_path.unlink(missing_ok=True)

    raise FileNotFoundError(
        f"Model '{onnx_file}' not found locally or in Hugging Face bucket '{HF_BUCKET_ID}': {last_err}"
    )


def get_session(model_key: str) -> ort.InferenceSession:
    if model_key not in MODEL_SPECS:
        raise ValueError(f"Unsupported model '{model_key}'. Expected one of {list(MODEL_SPECS.keys())}")
    if model_key not in _SESSION_CACHE:
        model_path = ensure_model_file(model_key)
        _SESSION_CACHE[model_key] = ort.InferenceSession(
            str(model_path), providers=["CPUExecutionProvider"]
        )
    return _SESSION_CACHE[model_key]


def _rational_to_float(val: Any) -> float:
    try:
        if isinstance(val, tuple) and len(val) == 2 and val[1]:
            return float(val[0]) / float(val[1])
        return float(val)
    except Exception:
        return 0.0


def _dms_to_deg(dms: Any, ref: str) -> Optional[float]:
    try:
        d = _rational_to_float(dms[0])
        m = _rational_to_float(dms[1])
        s = _rational_to_float(dms[2])
        deg = d + m / 60.0 + s / 3600.0
        if ref in ("S", "W"):
            deg = -deg
        return round(deg, 6)
    except Exception:
        return None


def extract_gps_from_image(img: Image.Image) -> Tuple[Optional[float], Optional[float]]:
    try:
        exif = img.getexif()
        if not exif:
            return None, None
        gps_ifd = None
        for tag_id, value in exif.items():
            if ExifTags.TAGS.get(tag_id) == "GPSInfo":
                gps_ifd = value
                break
        if not gps_ifd:
            return None, None
        gps_data = {ExifTags.GPSTAGS.get(k, k): v for k, v in gps_ifd.items()}
        lat = _dms_to_deg(gps_data.get("GPSLatitude"), gps_data.get("GPSLatitudeRef", "N"))
        lon = _dms_to_deg(gps_data.get("GPSLongitude"), gps_data.get("GPSLongitudeRef", "E"))
        return lat, lon
    except Exception:
        return None, None


def letterbox_preprocess(img: Image.Image, target_size: int = 640) -> Tuple[np.ndarray, float, int, int, int, int]:
    """
    Exact preprocessing per frontendinfo.txt:
    - RGB image
    - Letterbox resize preserving aspect ratio into 640x640 with RGB(114, 114, 114) padding
    - Normalize / 255.0 to float32 NCHW [1, 3, 640, 640]
    """
    orig_w, orig_h = img.size
    scale = min(target_size / orig_w, target_size / orig_h)
    new_w = max(1, int(round(orig_w * scale)))
    new_h = max(1, int(round(orig_h * scale)))

    resized = img.resize((new_w, new_h), Image.Resampling.BILINEAR)
    canvas = Image.new("RGB", (target_size, target_size), (114, 114, 114))
    pad_x = (target_size - new_w) // 2
    pad_y = (target_size - new_h) // 2
    canvas.paste(resized, (pad_x, pad_y))

    arr = np.asarray(canvas, dtype=np.float32) / 255.0
    nchw = np.transpose(arr, (2, 0, 1))[np.newaxis, ...]
    return np.ascontiguousarray(nchw, dtype=np.float32), scale, pad_x, pad_y, orig_w, orig_h


def nms_boxes(boxes: np.ndarray, scores: np.ndarray, iou_thres: float) -> List[int]:
    if len(boxes) == 0:
        return []
    x1 = boxes[:, 0]
    y1 = boxes[:, 1]
    x2 = boxes[:, 2]
    y2 = boxes[:, 3]
    areas = np.maximum(0.0, x2 - x1) * np.maximum(0.0, y2 - y1)
    order = scores.argsort()[::-1]

    keep: List[int] = []
    while order.size > 0:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break
        xx1 = np.maximum(x1[i], x1[order[1:]])
        yy1 = np.maximum(y1[i], y1[order[1:]])
        xx2 = np.minimum(x2[i], x2[order[1:]])
        yy2 = np.minimum(y2[i], y2[order[1:]])

        inter_w = np.maximum(0.0, xx2 - xx1)
        inter_h = np.maximum(0.0, yy2 - yy1)
        inter = inter_w * inter_h
        union = areas[i] + areas[order[1:]] - inter + 1e-6
        iou = inter / union
        inds = np.where(iou <= iou_thres)[0]
        order = order[inds + 1]
    return keep


def decode_predictions(
    raw_output: np.ndarray,
    conf_thres: float,
    iou_thres: float,
    max_det: int,
    scale: float,
    pad_x: int,
    pad_y: int,
    orig_w: int,
    orig_h: int,
    gps_lat: Optional[float],
    gps_lon: Optional[float],
) -> List[Dict[str, Any]]:
    preds = raw_output[0] if raw_output.ndim == 3 else raw_output
    if preds.size == 0:
        return [], None

    obj_conf = preds[:, 4:5]
    class_probs = preds[:, 5:9]
    class_scores = obj_conf * class_probs
    class_ids = np.argmax(class_scores, axis=1)
    confidences = class_scores[np.arange(len(preds)), class_ids]

    best_row = int(np.argmax(confidences))
    best_cls = int(class_ids[best_row])
    best_code, best_label = CLASS_NAMES[best_cls]
    peak_signal = {
        "damage_code": best_code,
        "damage_type": best_label,
        "confidence": round(float(confidences[best_row]), 4),
    }

    mask = confidences >= conf_thres
    if not np.any(mask):
        return [], peak_signal

    filtered_preds = preds[mask]
    filtered_cls = class_ids[mask]
    filtered_conf = confidences[mask]

    cx = filtered_preds[:, 0]
    cy = filtered_preds[:, 1]
    w = filtered_preds[:, 2]
    h = filtered_preds[:, 3]
    xyxy = np.stack([cx - w / 2.0, cy - h / 2.0, cx + w / 2.0, cy + h / 2.0], axis=1)

    candidates: List[Tuple[float, int, np.ndarray]] = []
    for cls_id in range(len(CLASS_NAMES)):
        cls_mask = filtered_cls == cls_id
        if not np.any(cls_mask):
            continue
        cls_boxes = xyxy[cls_mask]
        cls_scores = filtered_conf[cls_mask]
        keep_indices = nms_boxes(cls_boxes, cls_scores, iou_thres)
        for idx in keep_indices:
            candidates.append((float(cls_scores[idx]), cls_id, cls_boxes[idx]))

    candidates.sort(key=lambda item: item[0], reverse=True)
    candidates = candidates[:max_det]

    detections: List[Dict[str, Any]] = []
    for score, cls_id, box in candidates:
        x1 = float(np.clip((box[0] - pad_x) / scale, 0.0, orig_w))
        y1 = float(np.clip((box[1] - pad_y) / scale, 0.0, orig_h))
        x2 = float(np.clip((box[2] - pad_x) / scale, 0.0, orig_w))
        y2 = float(np.clip((box[3] - pad_y) / scale, 0.0, orig_h))

        box_area_ratio = ((x2 - x1) / max(1, orig_w)) * ((y2 - y1) / max(1, orig_h))
        code, label = CLASS_NAMES[cls_id]

        if code in ("D40", "D20") and box_area_ratio >= 0.03:
            severity = "High"
        elif code == "D40" or box_area_ratio >= 0.02:
            severity = "Medium"
        else:
            severity = "Low"

        detections.append(
            {
                "damage_code": code,
                "damage_type": label,
                "confidence": round(score, 4),
                "severity": severity,
                "bbox_xyxy": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
                "gps_lat": gps_lat,
                "gps_lon": gps_lon,
            }
        )

    return detections, peak_signal


def parse_multipart(content_type: str, body: bytes) -> Tuple[Dict[str, str], Optional[bytes], str]:
    header_bytes = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8")
    msg = email.parser.BytesParser(policy=email.policy.default).parsebytes(header_bytes + body)
    fields: Dict[str, str] = {}
    file_bytes: Optional[bytes] = None
    filename = "road_sample.jpg"

    if msg.is_multipart():
        for part in msg.iter_parts():
            name = part.get_param("name", header="content-disposition")
            part_filename = part.get_filename()
            payload = part.get_payload(decode=True) or b""
            if part_filename or name == "file":
                file_bytes = payload
                if part_filename:
                    filename = part_filename
            elif name:
                fields[name] = payload.decode("utf-8", errors="replace").strip()

    return fields, file_bytes, filename


class InferenceHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: Dict[str, Any]) -> None:
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.end_headers()

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path in ("/health", "/"):
            cached = [
                k for k, spec in MODEL_SPECS.items() if (MODELS_DIR / spec["onnx_file"]).exists()
            ]
            self._send_json(
                200,
                {
                    "status": "ok",
                    "models": list(MODEL_SPECS.keys()),
                    "cached_models": cached,
                    "loaded": list(_SESSION_CACHE.keys()),
                    "hf_bucket": HF_BUCKET_ID,
                },
            )
            return

        if path == "/models":
            self._send_json(200, {"models": MODEL_SPECS})
            return

        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        if path != "/predict":
            self._send_json(404, {"error": "Not found"})
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(content_length)
            content_type = self.headers.get("Content-Type", "")

            if "multipart/form-data" in content_type:
                fields, image_bytes, filename = parse_multipart(content_type, body)
            elif "application/json" in content_type:
                data = json.loads(body.decode("utf-8"))
                fields = {k: str(v) for k, v in data.items() if k not in ("image_base64", "image_url")}
                filename = str(data.get("filename", "road_sample.jpg"))
                b64 = str(data.get("image_base64", ""))
                image_url = str(data.get("image_url", "")).strip()
                if b64:
                    if "," in b64:
                        b64 = b64.split(",", 1)[1]
                    image_bytes = base64.b64decode(b64)
                elif image_url.startswith(("http://", "https://")):
                    req = UrlRequest(image_url, headers={"User-Agent": "CivicRoad-Inference/1.0"})
                    with urlopen(req, timeout=15) as resp:
                        image_bytes = resp.read()
                else:
                    image_bytes = None
            else:
                self._send_json(400, {"error": "Expected multipart/form-data or application/json"})
                return

            if not image_bytes:
                self._send_json(400, {"error": "Missing image file"})
                return

            model_key = fields.get("model_name", "yolov5m")
            conf_thres = float(fields.get("conf_thres", "0.25"))
            iou_thres = float(fields.get("iou_thres", "0.50"))
            max_det = int(fields.get("max_det", "100"))

            conf_thres = max(0.01, min(0.95, conf_thres))
            iou_thres = max(0.10, min(0.90, iou_thres))
            max_det = max(1, min(300, max_det))

            raw_img = Image.open(io.BytesIO(image_bytes))
            gps_lat, gps_lon = extract_gps_from_image(raw_img)
            img = ImageOps.exif_transpose(raw_img).convert("RGB")

            t0 = time.perf_counter()
            input_tensor, scale, pad_x, pad_y, orig_w, orig_h = letterbox_preprocess(img, 640)
            session = get_session(model_key)
            output_name = MODEL_SPECS[model_key]["output_name"]
            outputs = session.run([output_name], {"images": input_tensor})
            detections, peak_signal = decode_predictions(
                outputs[0],
                conf_thres=conf_thres,
                iou_thres=iou_thres,
                max_det=max_det,
                scale=scale,
                pad_x=pad_x,
                pad_y=pad_y,
                orig_w=orig_w,
                orig_h=orig_h,
                gps_lat=gps_lat,
                gps_lon=gps_lon,
            )
            inference_ms = round((time.perf_counter() - t0) * 1000.0, 1)

            self._send_json(
                200,
                {
                    "image": filename,
                    "model_key": model_key,
                    "model_used": MODEL_SPECS[model_key]["name"],
                    "inference_ms": inference_ms,
                    "image_size": {"width": orig_w, "height": orig_h},
                    "peak_signal": peak_signal,
                    "detections": detections,
                },
            )
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def log_message(self, format: str, *args: Any) -> None:
        print(f"[RDD2022 Inference] {self.address_string()} - {format % args}")


def main() -> None:
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8000"))
    server = ThreadingHTTPServer((host, port), InferenceHandler)
    print(f"RDD2022 ONNX Inference Server listening on http://{host}:{port}")
    print(f"Models directory: {MODELS_DIR}")
    server.serve_forever()


if __name__ == "__main__":
    main()
