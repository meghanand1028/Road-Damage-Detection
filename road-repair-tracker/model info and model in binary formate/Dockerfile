FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY inference_server.py .

ENV HOST=0.0.0.0
ENV PORT=7860
ENV HF_BUCKET_ID=meghanand1028/onnx_model-bucket

EXPOSE 7860

CMD ["python", "inference_server.py"]

