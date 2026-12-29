# CivicRoad — Complete Project Report & Technical Documentation

> **Living Document Notice**: This report covers the entire **CivicRoad (`road-repair-tracker`)** platform from architecture to deployment and is updated in parallel with every code change.

---

## 1. Project Overview

**CivicRoad** is a full-stack municipal road damage detection, citizen reporting, and DPW repair operations platform built for local & cloud workflows. It connects:
1. **Citizens (`User Panel`)**: Report potholes, deep cracks, sunken manholes, and road hazards using GPS geo-tagged photos and track repair status live.
2. **Department of Public Works (`DPW Admin Panel`)**: Monitor complaints, inspect geo-tagged spots, run multi-image **AI Road Damage Detection (YOLOv5m / YOLOv7 / TPH-YOLOv5 ONNX)** in sections, view active Admin & User Panel sign-ins (read-only), manage contractors, and dispatch email work orders.

---

## 2. Technology Stack & Languages

| Layer | Technologies & Languages |
| :--- | :--- |
| **Mobile App Framework** | **TypeScript** (`~6.0.3`, strict mode), **React** (`19.2.3`), **React Native** (`0.86.3`), **Expo SDK 57** (`~57.0.26`) |
| **Navigation** | `@react-navigation/native`, `@react-navigation/native-stack`, `@react-navigation/bottom-tabs` |
| **Authentication** | **Firebase Authentication** (`firebase ^12.19.0`) — Email/Password, `+91` Mobile Alias, Google OAuth (`expo-auth-session`, `expo-web-browser`), JWT ID Tokens |
| **Cloud Database** | **Firebase Cloud Firestore** (`db` in `src/services/firebase.ts`) + **AsyncStorage** (`@react-native-async-storage/async-storage`) offline persistence/cache |
| **AI Inference Backend** | **Python 3**, **ONNX Runtime** (`onnxruntime`), **NumPy**, **Pillow (`PIL`)** (`model info and model in binary formate/inference_server.py`) |
| **Location & Geo-Tagging** | `expo-location`, OpenStreetMap Nominatim Reverse Geocoding, Python `PIL.ExifTags` GPS extraction, Google Maps Satellite/Street Links |
| **Device Media & Mail** | `expo-image-picker`, `expo-mail-composer`, `@expo/vector-icons`, `expo-linear-gradient` |

---

## 3. Application Pages & Navigation Architecture

Routing is defined in `src/navigation/AppNavigator.tsx` with strict role-based navigation stacks (`guest` → `Login`, `user` → `MainTabs`, `admin` → `AdminTabs`):

### A. Authentication Portal
- **`Login` (`src/screens/LoginScreen.tsx`)**:
  - Role toggle: **Citizen / Resident (`user`)** vs **DPW Admin (`admin`)**.
  - **Create Account (Sign Up)**: Username, Age (13–120), Area/Address, `+91` 10-digit Mobile and/or Email, Password, Men/Women default avatar or custom photo.
  - **Sign In**: Accepts Username, Email, or 10-digit/`+91` Mobile + Password.
  - **Continue with Google**: Google Sign-In credential verification via Firebase Auth.
  - **Reset Password**: Sends Firebase password reset email for email-backed accounts.
  - **Strict Role Separation**: User accounts cannot access Admin Panel and vice versa.

### B. Citizen User Panel (`MainTabs`)
- **`HomeTab` (`src/screens/HomeScreen.tsx`)**: Citizen home dashboard showing recent road hazard complaints, geo-tagged road image thumbnails, and quick camera/gallery reporting actions.
- **`Report` (`src/screens/ReportScreen.tsx`)**: Guided road hazard submission form:
  - Camera capture / gallery selection or bundled road samples (`ComplaintRoadImage`), encoded portably for cross-device Firestore persistence.
  - Live GPS detection (`locationService.ts`), Google Geo-Tag watermark overlay, severity/category tagging, and citizen verification details.
- **`MyReportsTab` (`src/screens/MyReportsScreen.tsx`)**: Tracks submitted citizen reports filtered by status (`all`, `new`, `under-review`, `assigned`, `resolved`).
- **`ComplaintDetail` (`src/screens/ComplaintDetailScreen.tsx`)**: Detailed citizen view of a specific complaint, its geo-tagged photo, Google Maps spot link, and defect attributes.
- **`ProfileTab` (`src/screens/ProfileScreen.tsx`)**: User profile card (Men/Women avatar switcher, theme toggle, user reports summary, and **Sign Out**).

### C. DPW Admin Panel (`AdminTabs`)
- **`AdminDashboardTab` (`src/screens/AdminDashboardScreen.tsx`)**: Operations overview with live incident KPIs, search by ID/street/ward, quick navigation to **Work Order Mail**, **Contractors**, **Active Users/Panels** (`AdminUsers`), and **Logout**, plus urgent road hazard feed with road photos.
- **`AdminComplaintsTab` / `AdminComplaints` (`src/screens/AdminComplaintsScreen.tsx`)**: Searchable and filterable complaints queue with expandable cards, status progression (`Mark Under Review`, `Mark In Progress`, `Complete & Resolve`), and direct citizen call triggers.
- **`AdminComplaintDetail` (`src/screens/AdminComplaintDetailScreen.tsx`)**: Detailed inspection spot view featuring geo-tagged image viewport with bounding-box overlay toggle, interactive Satellite/Street spot coordinates + Google Maps launcher, citizen contact card, status controls, and complaint deletion when resolved.
- **`AdminEmailsTab` / `AdminEmails` (`src/screens/AdminEmailsScreen.tsx`)**: Official DPW Work Order email console:
  - Compose new work orders to contractors with **linked Citizen Complaints** or **attached AI Road Inspection Section reports**, editable road location, priority levels, and subject templates.
  - Automatically syncs linked complaints to `'assigned'` / `'in-progress'` / `'resolved'`.
  - Dual thread actions: **Reply to Contractor** (sends real follow-up via `MailComposer`/`mailto:` using signed-in admin identity) and **Log Contractor Reply** (records progress % & ETA), plus Call, Mark Completed, and Delete Thread.
- **`AdminContractorsTab` (`src/screens/AdminContractorsScreen.tsx`) & `AdminContractorDetail` (`src/screens/AdminContractorDetailScreen.tsx`)**: Clean Contractor Directory showing name, specialty, contact person, phone, email, and assigned wards, plus modal to register/onboard new contractors to Firestore (`contractors`).
- **`AdminAnalyticsTab` (`src/screens/AdminAnalyticsScreen.tsx`)**: Section-wise AI Road Damage Model Analysis:
  - Auto-connects to the Python ONNX inference engine (`autoConnectModelEngine`).
  - Organizes multiple road images into named sections (`Road Analysis 1`, custom names) with Enter/Exit section navigation.
  - Supports multi-image gallery upload, camera capture, and importing geo-tagged citizen complaint photos.
  - Displays bounding boxes overlaid on each image (`D00`–`D40`), section-wise written summary (`buildWrittenSectionSummary`), and persists sections + uploaded images in Firestore (`analysisSections` & `analysisImages`).
- **`AdminUsers` (`src/screens/AdminUsersScreen.tsx`)**: Real-time **Read-Only** account & active panel directory showing **who is signed in** across both the **Admin Panel** and **User Panel**, filterable by `All`, `Signed In`, `User Panel`, and `Admin Panel`.

---

## 4. AI Road Damage Detection Models (`RDD2022`)

Configured in `src/services/modelAnalysisService.ts` and served by `model info and model in binary formate/inference_server.py`:

| Model | ONNX File | Size | Input Tensor | Output Tensor | Validation Metrics (mAP@0.5 / P / R / F1) |
| :--- | :--- | :---: | :--- | :--- | :--- |
| **YOLOv5m** *(Default)* | `frontend_models/yolov5m_rdd2022.onnx` | `80.0 MB` | `images [1, 3, 640, 640]` | `output0 [1, 25200, 9]` | `0.1451` / `0.223` / `0.2301` / `0.2265` |
| **YOLOv7** | `frontend_models/yolov7_rdd2022.onnx` | `139.3 MB` | `images [1, 3, 640, 640]` | `output [1, 25200, 9]` | `0.0753` / `0.3683` / `0.1178` / `0.1785` |
| **TPH-YOLOv5** | `frontend_models/tph_yolov5_rdd2022.onnx` | `82.2 MB` | `images [1, 3, 640, 640]` | `output0 [1, 102000, 9]` | `0.0160` / `0.5179` / `0.0836` / `0.1440` |

- **Detected Road Damage Classes (`RDD2022`)**:
  - `D00` — Longitudinal Crack
  - `D10` — Transverse Crack
  - `D20` — Alligator Crack
  - `D40` — Pothole
- **Inference Pipeline**:
  - React Native sends JSON payloads (`image_base64` or `image_url`) to `/predict` with `conf_thres` (default `0.15` calibrated for starter weights), `iou_thres` (`0.50`), and `max_det` (`100`).
  - `inference_server.py` fixes EXIF orientation (`ImageOps.exif_transpose`), extracts embedded EXIF GPS (`extract_gps_from_image`), letterboxes to `640x640`, runs `onnxruntime.InferenceSession`, applies NMS, and returns normalized bounding boxes (`bbox_xyxy`), class code, severity (`High` / `Medium` / `Low`), and inference latency.

---

## 5. Geo-Tagging & Location Resources

Implemented across `src/services/locationService.ts`, `src/screens/ReportScreen.tsx`, `src/screens/ComplaintDetailScreen.tsx`, `src/screens/AdminComplaintDetailScreen.tsx`, and `inference_server.py`:
- **Live GPS Capture**: `expo-location` (`requestForegroundPermissionsAsync`, `getCurrentPositionAsync` with high accuracy) captures latitude, longitude, altitude, and GPS precision radius.
- **Reverse Geocoding**: Queries OpenStreetMap Nominatim (`/reverse?format=json`) with timeout fallback to native `Location.reverseGeocodeAsync`, defaulting cleanly to `DEFAULT_LIVE_SPOT` (Nashik, Maharashtra) if location services are disabled.
- **Photo Watermark & Satellite Map**: Stamps coordinates, altitude, street, and date onto complaint photos, and opens exact GPS coordinates in Google Maps Satellite mode (`&t=k&z=19`).
- **Offline/Cross-Device Image Guarantee**: `src/components/ComplaintRoadImage.tsx` renders local/data/remote road images with automatic fallback to bundled assets (`assets/road-pothole.jpg`, `assets/road-cluster.jpg`, `assets/road-crack.jpg`, `assets/road-manhole.jpg`) on missing or failing URIs.

---

## 6. Authentication & Security Architecture

Managed in `src/services/firebase.ts` and `src/services/userSession.ts`:
- **Persistence**: React Native auth persistence via `initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) })`.
- **Supported Methods**:
  1. **Email & Password** (`createUserWithEmailAndPassword` / `signInWithEmailAndPassword`)
  2. **`+91` 10-Digit Mobile + Password** (mapped deterministically to `${digits}@phone.civicroad.app` and indexed in Firestore `users`)
  3. **Username + Password** (resolved via Firestore `users` query on `usernameLower`)
  4. **Google Sign-In** (`GoogleAuthProvider.credential` + `signInWithCredential`)
  5. **Password Reset** (`sendPasswordResetEmail`)
- **JWT Token & Authorization**: Stores Firebase ID JWT token in `AsyncStorage`, refreshes automatically via `getAuthToken()`, and attaches `Authorization: Bearer <token>` on API calls via `getAuthHeaders()`.
- **Role Enforcement & Live Presence**:
  - `assertRoleMatch` enforces strict separation between `user` (Citizen Panel) and `admin` (DPW Admin Panel).
  - Every sign-in, session resume, and sign-out updates `users/{uid}` in Firestore with `role`, `isSignedIn`, `activePanel`, `lastSignedInAt`, `lastSignedOutAt`, and `lastActiveAt`.

---

## 7. Database & Image Storage Architecture (Firebase Cloud Firestore)

All core sections of the app now synchronize with Firebase Cloud Firestore (`src/services/firebase.ts` & `src/services/firestoreService.ts`) with offline `AsyncStorage` caching:

| Firestore Collection | Managed By | Stored Data |
| :--- | :--- | :--- |
| **`users`** | `userSession.ts` | Account UID, username, role (`user`/`admin`), phone/digits, email, age, address, gender, avatar/photoUri, **`isSignedIn`**, **`activePanel`**, `lastSignedInAt`, `lastSignedOutAt`, `lastActiveAt`. |
| **`complaints`** | `complaintsStore.ts` | Complaint ID, title, category, severity, status (`new`, `under-review`, `assigned`, `in-progress`, `resolved`), GPS `location`, citizen details, `geoTagImage` (with portable `data:image/jpeg;base64,...` road image URI), `assignedContractor`. |
| **`analysisSections`** | `modelAnalysisService.ts` | AI inspection section metadata (`id`, `name`, `modelKey`, `createdAt`, `updatedAt`, `createdByUid`, `createdByName`, item list & detections). |
| **`analysisImages`** | `modelAnalysisService.ts` | Dedicated per-image documents storing **uploaded/captured road images (`imageDataUrl`)**, filenames, natural dimensions, YOLO detections, model used, inference ms, and uploader identity (avoids Firestore's 1 MB per-document limit when analyzing 10+ images per section). |
| **`contractors`** | `contractorEmailStore.ts` | Registered municipal contractors (`id`, name, contactPerson, phone, email, specialty, assignedWards) including newly onboarded contractors. |
| **`emailThreads`** | `contractorEmailStore.ts` | Dispatch work order email threads, contractor/admin follow-up messages, repair progress %, and linked complaint references. |

### Firebase Environment & Rules Setup
1. Set your Firebase keys in `.env`:
   - `EXPO_PUBLIC_FIREBASE_API_KEY`
   - `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN`
   - `EXPO_PUBLIC_FIREBASE_PROJECT_ID`
   - `EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET`
   - `EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
   - `EXPO_PUBLIC_FIREBASE_APP_ID`
2. Ensure **Email/Password** (and **Google** if used) providers are enabled in **Firebase Console → Authentication → Sign-in method**.
3. Deploy `firestore.rules` (currently permissive for development/testing; tighten to `request.auth != null` before public release).

---

## 8. Free Deployment Guide (Recommended for Local-First Projects)

Since you run this project primarily locally and want **100% free hosting**, here is the best free-tier architecture tailored to CivicRoad's exact components:

1. **Database & Authentication — Firebase Spark Plan (Free)**
   - **Why**: Already integrated (`firebase ^12.19.0`).
   - **Free Limits**: Unlimited Email/Password & Google auth, **1 GiB Firestore storage**, **50,000 reads/day**, **20,000 writes/day**.
   - **How**: Keep your `.env` Firebase credentials active; all Users, Admins, Complaints, Contractors, Email Threads, AI Sections, and Analysis Images sync automatically.

2. **Python ONNX Road Damage AI Server — Hugging Face Bucket (`meghanand1028/onnx_model-bucket`) + Docker Space (Free)**
   - **Model Storage Bucket**: `https://huggingface.co/buckets/meghanand1028/onnx_model-bucket` stores the 3 ONNX binaries (`yolov5m_rdd2022.onnx`, `yolov7_rdd2022.onnx`, `tph_yolov5_rdd2022.onnx` — ~301.5 MB total).
   - **Why Hugging Face Spaces**: Free CPU Basic Docker Space gives **16 GB RAM & 2 vCPUs for free** with a public HTTPS URL—enough headroom for all 3 ONNX models (`yolov7` is 139.3 MB), whereas 512 MB PaaS tiers can run out of memory.
   - **How to Deploy**:
     1. Upload `yolov5m_rdd2022.onnx`, `yolov7_rdd2022.onnx`, and `tph_yolov5_rdd2022.onnx` from `model info and model in binary formate/frontend_models/` into `meghanand1028/onnx_model-bucket` (either via the Hugging Face bucket web UI or `hf buckets upload meghanand1028/onnx_model-bucket ./frontend_models`).
     2. Create a free Hugging Face Space choosing **Docker** and upload `model info and model in binary formate/inference_server.py`, `requirements.txt`, and `Dockerfile` (already configured with `PORT=7860` and `HF_BUCKET_ID=meghanand1028/onnx_model-bucket`). `inference_server.py` automatically downloads missing `.onnx` models from the bucket at first inference (`ensure_model_file`).
     3. Put your Space URL in `.env`:
        `EXPO_PUBLIC_MODEL_API_URL=https://meghanand1028-<space-name>.hf.space`
     4. Until deployed, running `npm start` locally on your PC automatically starts `inference_server.py` on port `8000` alongside Expo!

3. **Mobile App — Expo Go (Local Dev) & EAS Build Free Tier (Installable Android APK)**
   - **Local**: Run `npm start` (or `npm start -- --tunnel` across different networks) and scan with **Expo Go**.
   - **Standalone APK**: Use `eas.json` (`eas build -p android --profile preview`) on Expo's free tier to generate an `.apk` file you can install directly on any Android phone without needing a PC running Metro.

---

## 9. Parallel Change & Update Log

- **2026-12-29 (GitHub Sync Preparation)**:
  - Updated `.gitignore` to exclude `.env`, `__pycache__/`, `*.pyc`, and large `.onnx`/`.pt` weights (hosted on Hugging Face bucket `meghanand1028/onnx_model-bucket`) before pushing to GitHub.
- **2026-12-24 (Hugging Face Bucket & Space Packaging)**:
  - Integrated Hugging Face Storage Bucket `meghanand1028/onnx_model-bucket` into `model info and model in binary formate/inference_server.py` (`ensure_model_file` auto-downloads missing `.onnx` models from `https://huggingface.co/buckets/meghanand1028/onnx_model-bucket/resolve/<onnx_file>`).
  - Added `model info and model in binary formate/Dockerfile` and `requirements.txt` ready for zero-cost Hugging Face Docker Space deployment on port `7860`.
- **2026-12-24 (Database & Documentation Upgrade)**:
  - Connected `AdminUsersScreen` & `userSession.ts` to live Firestore tracking (`isSignedIn`, `activePanel`, `lastSignedInAt`, `lastSignedOutAt`) so admins see who is signed into both the **Admin Panel** and **User Panel** in real time (read-only).
  - Connected `modelAnalysisService.ts` & `AdminAnalyticsScreen.tsx` to Firestore **`analysisSections`** and **`analysisImages`** collections so every section, applied road image, and YOLO detection result persists in the cloud database.
  - Wired `AdminContractorsScreen.tsx` contractor onboarding modal to `contractorEmailStore.addContractor` & Firestore `contractors` live sync.
  - Ensured `ReportScreen.tsx` converts local road photos (`file://`) into portable base64 data URIs (`<= 700 KB`) for cross-device Firestore complaint image storage.
  - Created `PROJECT_REPORT.md` as the persistent end-to-end project report and updated `AGENTS.md` to keep it synchronized on future updates.
- **2026-12-15 (UI Cleanup, Mail Overhaul & Guaranteed Complaint Road Images)**:
  - Simplified `AdminContractorsScreen` & `AdminContractorDetailScreen` (removed `Firms Active`, `Avg SLA`, `Crews On-Duty`, and `Fleet Allocation`).
  - Overhauled `AdminEmailsScreen` & `contractorEmailStore.ts`: added Header Compose button, AI Inspection Section attachment, complaint status sync, real Admin follow-ups, offline contractor log mode, and thread deletion.
  - Removed time-range filters and KPI cards from `AdminAnalyticsScreen`.
  - Removed `Live Dispatch Sync` and `Citizen Complaints & Suggestions` from `AdminDashboardScreen`; removed `Contractor Dispatch Selection` and citizen suggestion blocks across complaint screens; bundled local road images and created `ComplaintRoadImage.tsx` so every complaint always shows a road image.
