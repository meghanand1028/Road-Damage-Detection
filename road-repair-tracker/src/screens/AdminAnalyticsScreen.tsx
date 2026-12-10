import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  LayoutChangeEvent,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { theme } from '../../theme';
import { useTheme } from '../context/ThemeContext';
import { Complaint, complaintsStore } from '../services/complaintsStore';
import {
  AnalysisResult,
  analyzeRoadImage,
  checkServerHealth,
  DAMAGE_CLASS_MAP,
  DAMAGE_CLASSES,
  DamageCode,
  getSavedServerUrl,
  ModelKey,
  RDD_MODELS,
  saveServerUrl,
} from '../services/modelAnalysisService';

type TimeRange = 'all' | '7d' | '30d' | '90d';

export function AdminAnalyticsScreen() {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();

  // Live complaints & range filter
  const [selectedRange, setSelectedRange] = useState<TimeRange>('all');
  const [complaints, setComplaints] = useState<Complaint[]>(complaintsStore.getComplaints());

  // Model & inference config
  const [selectedModel, setSelectedModel] = useState<ModelKey>('yolov5m');
  const [confThres, setConfThres] = useState<number>(0.25);
  const [iouThres, setIouThres] = useState<number>(0.5);
  const [maxDet, setMaxDet] = useState<number>(100);
  const [enabledClasses, setEnabledClasses] = useState<DamageCode[]>([
    'D00',
    'D10',
    'D20',
    'D40',
  ]);

  // Inference server connection
  const [serverUrl, setServerUrl] = useState<string>('');
  const [serverStatus, setServerStatus] = useState<{
    checked: boolean;
    online: boolean;
    message: string;
  }>({ checked: false, online: false, message: 'Not connected' });
  const [isCheckingServer, setIsCheckingServer] = useState(false);

  // Image analysis state
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [imageNaturalSize, setImageNaturalSize] = useState<{ width: number; height: number } | null>(
    null
  );
  const [previewWidth, setPreviewWidth] = useState<number>(0);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
  const [reportPickerVisible, setReportPickerVisible] = useState(false);

  useEffect(() => {
    const unsub = complaintsStore.subscribe(() => {
      setComplaints([...complaintsStore.getComplaints()]);
    });
    getSavedServerUrl().then((url) => {
      setServerUrl(url);
    });
    return unsub;
  }, []);

  // Filter complaints genuinely by timestamp when a range is chosen
  const filteredComplaints = useMemo(() => {
    if (selectedRange === 'all') return complaints;
    const days = selectedRange === '7d' ? 7 : selectedRange === '30d' ? 30 : 90;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return complaints.filter((c) => {
      const ts = Date.parse(c.timestamp);
      return Number.isFinite(ts) ? ts >= cutoff : true;
    });
  }, [complaints, selectedRange]);

  // Live KPI metrics derived strictly from app complaints
  const totalDetected = filteredComplaints.length;
  const criticalCount = filteredComplaints.filter((c) => c.severity === 'Critical').length;
  const pendingCount = filteredComplaints.filter(
    (c) => c.status === 'new' || c.status === 'under-review'
  ).length;
  const inProgressCount = filteredComplaints.filter(
    (c) => c.status === 'assigned' || c.status === 'in-progress'
  ).length;
  const resolvedCount = filteredComplaints.filter((c) => c.status === 'resolved').length;
  const resolutionRate =
    totalDetected > 0 ? Math.round((resolvedCount / totalDetected) * 100) : 0;

  const activeModelSpec =
    RDD_MODELS.find((m) => m.key === selectedModel) || RDD_MODELS[0];

  const cardBg = isDark ? '#09090b' : '#ffffff';
  const cardBorder = isDark ? '#27272a' : '#e4e4e7';
  const surfaceMuted = isDark ? '#18181b' : '#f4f4f5';
  const textPrimary = isDark ? '#ffffff' : '#09090b';
  const textSecondary = isDark ? '#a1a1aa' : '#52525b';

  const selectImageForAnalysis = (uri: string, dims?: { width: number; height: number }) => {
    setSelectedImageUri(uri);
    setAnalysisResult(null);
    setAnalysisError(null);
    if (dims && dims.width > 0 && dims.height > 0) {
      setImageNaturalSize(dims);
    } else {
      Image.getSize(
        uri,
        (w, h) => setImageNaturalSize({ width: w, height: h }),
        () => setImageNaturalSize({ width: 640, height: 480 })
      );
    }
  };

  const handlePickFromGallery = async () => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Needed', 'Allow photo library access to analyze road images.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.9,
        exif: true,
      });
      if (!res.canceled && res.assets && res.assets.length > 0) {
        const asset = res.assets[0];
        selectImageForAnalysis(asset.uri, {
          width: asset.width || 640,
          height: asset.height || 480,
        });
      }
    } catch {
      Alert.alert('Gallery Error', 'Unable to open photo library.');
    }
  };

  const handleCaptureCamera = async () => {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Camera Needed', 'Allow camera access to capture road surface photos.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.9,
        exif: true,
      });
      if (!res.canceled && res.assets && res.assets.length > 0) {
        const asset = res.assets[0];
        selectImageForAnalysis(asset.uri, {
          width: asset.width || 640,
          height: asset.height || 480,
        });
      }
    } catch {
      Alert.alert('Camera Error', 'Unable to open camera.');
    }
  };

  const handleTestServer = async () => {
    if (isCheckingServer) return;
    setIsCheckingServer(true);
    const saved = await saveServerUrl(serverUrl);
    setServerUrl(saved);
    const status = await checkServerHealth(saved);
    setServerStatus({ checked: true, online: status.online, message: status.message });
    setIsCheckingServer(false);
  };

  const handleRunAnalysis = async () => {
    if (!selectedImageUri) {
      setAnalysisError('Select a road image from Gallery, Camera, or Reported Photos first.');
      return;
    }
    if (enabledClasses.length === 0) {
      setAnalysisError('Select at least one damage class filter (D00–D40).');
      return;
    }

    setIsAnalyzing(true);
    setAnalysisError(null);

    try {
      const saved = await saveServerUrl(serverUrl);
      setServerUrl(saved);
      const res = await analyzeRoadImage({
        serverUrl: saved,
        imageUri: selectedImageUri,
        modelName: selectedModel,
        confThres,
        iouThres,
        maxDet,
        enabledClasses,
      });
      setAnalysisResult(res);
      setServerStatus({
        checked: true,
        online: true,
        message: `Connected (${res.model_used})`,
      });
    } catch (err: any) {
      setAnalysisError(
        err?.message ||
          'Model inference failed. Start inference_server.py and verify the server URL.'
      );
      setServerStatus((prev) => ({
        ...prev,
        checked: true,
        online: false,
      }));
    } finally {
      setIsAnalyzing(false);
    }
  };

  const toggleClass = (code: DamageCode) => {
    setEnabledClasses((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const stepValue = (
    setter: React.Dispatch<React.SetStateAction<number>>,
    delta: number,
    min: number,
    max: number,
    decimals = 2
  ) => {
    setter((prev) => {
      const next = Math.min(max, Math.max(min, prev + delta));
      return Number(next.toFixed(decimals));
    });
  };

  const previewAspect = useMemo(() => {
    const dims = analysisResult?.image_size || imageNaturalSize;
    if (!dims || !dims.width || !dims.height) return 4 / 3;
    return Math.min(2.2, Math.max(0.65, dims.width / dims.height));
  }, [analysisResult, imageNaturalSize]);

  const previewHeight = previewWidth > 0 ? previewWidth / previewAspect : 220;

  const handlePreviewLayout = (e: LayoutChangeEvent) => {
    setPreviewWidth(e.nativeEvent.layout.width);
  };

  return (
    <View
      style={[
        styles.container,
        { paddingTop: insets.top, backgroundColor: isDark ? '#000000' : '#f8fafc' },
      ]}
    >
      {/* Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: isDark ? '#000000' : '#ffffff', borderBottomColor: cardBorder },
        ]}
      >
        <View style={styles.headerTop}>
          <View>
            <Text style={[styles.headerTitle, { color: textPrimary }]}>Civic Road Analytics</Text>
            <Text style={[styles.headerSubtitle, { color: textSecondary }]}>
              Live Metrics & RDD2022 Model Image Analysis
            </Text>
          </View>
          <View style={[styles.modelHeaderBadge, { backgroundColor: theme.colors.primary + '15' }]}>
            <MaterialIcons name="memory" size={14} color={theme.colors.primary} />
            <Text style={styles.modelHeaderBadgeText}>{activeModelSpec.name}</Text>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.rangeScroller}
          contentContainerStyle={styles.rangeContent}
        >
          {(
            [
              { key: 'all', label: 'All Time' },
              { key: '7d', label: '7 Days' },
              { key: '30d', label: '30 Days' },
              { key: '90d', label: '90 Days' },
            ] as { key: TimeRange; label: string }[]
          ).map((r) => (
            <TouchableOpacity
              key={r.key}
              style={[
                styles.rangePill,
                { backgroundColor: surfaceMuted },
                selectedRange === r.key && styles.rangePillActive,
              ]}
              onPress={() => setSelectedRange(r.key)}
            >
              <Text
                style={[
                  styles.rangeText,
                  { color: textSecondary },
                  selectedRange === r.key && styles.rangeTextActive,
                ]}
              >
                {r.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Top 4 Live KPI Cards */}
        <View style={styles.kpiGrid}>
          <View style={[styles.kpiCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.kpiHeader}>
              <Text style={[styles.kpiLabel, { color: textSecondary }]}>Total Reports</Text>
              <View style={[styles.kpiIconBox, { backgroundColor: theme.colors.errorContainer }]}>
                <MaterialIcons name="warning" size={16} color={theme.colors.onErrorContainer} />
              </View>
            </View>
            <Text style={[styles.kpiValue, { color: textPrimary }]}>{totalDetected}</Text>
            <View style={styles.kpiTrend}>
              <MaterialIcons name="priority-high" size={14} color={theme.colors.error} />
              <Text style={[styles.kpiTrendText, { color: theme.colors.error }]}>
                {criticalCount} Critical
              </Text>
            </View>
          </View>

          <View style={[styles.kpiCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.kpiHeader}>
              <Text style={[styles.kpiLabel, { color: textSecondary }]}>Pending Review</Text>
              <View
                style={[styles.kpiIconBox, { backgroundColor: theme.colors.secondaryContainer }]}
              >
                <MaterialIcons
                  name="hourglass-top"
                  size={16}
                  color={theme.colors.onSecondaryContainer}
                />
              </View>
            </View>
            <Text style={[styles.kpiValue, { color: textPrimary }]}>{pendingCount}</Text>
            <View style={styles.kpiTrend}>
              <MaterialIcons name="inbox" size={13} color={textSecondary} />
              <Text style={[styles.kpiTrendText, { color: textSecondary }]}>
                Awaiting dispatch
              </Text>
            </View>
          </View>

          <View style={[styles.kpiCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.kpiHeader}>
              <Text style={[styles.kpiLabel, { color: textSecondary }]}>In Progress</Text>
              <View
                style={[styles.kpiIconBox, { backgroundColor: theme.colors.tertiaryContainer }]}
              >
                <MaterialIcons
                  name="engineering"
                  size={16}
                  color={theme.colors.onTertiaryContainer}
                />
              </View>
            </View>
            <Text style={[styles.kpiValue, { color: textPrimary }]}>{inProgressCount}</Text>
            <View style={styles.kpiTrend}>
              <MaterialIcons name="construction" size={13} color={theme.colors.primary} />
              <Text style={[styles.kpiTrendText, { color: textSecondary }]}>
                Assigned / Active
              </Text>
            </View>
          </View>

          <View style={[styles.kpiCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.kpiHeader}>
              <Text style={[styles.kpiLabel, { color: textSecondary }]}>Resolution Rate</Text>
              <View style={[styles.kpiIconBox, { backgroundColor: theme.colors.primaryFixed }]}>
                <MaterialIcons name="verified" size={16} color={theme.colors.onPrimaryFixed} />
              </View>
            </View>
            <Text style={[styles.kpiValue, { color: textPrimary }]}>{resolutionRate}%</Text>
            <View style={styles.kpiTrend}>
              <MaterialIcons name="check-circle" size={13} color={theme.colors.tertiary} />
              <Text style={[styles.kpiTrendText, { color: theme.colors.tertiary }]}>
                {resolvedCount} resolved
              </Text>
            </View>
          </View>
        </View>

        {/* Model Selector & Architecture Specs */}
        <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderLeft}>
              <MaterialIcons name="hub" size={20} color={theme.colors.primary} />
              <Text style={[styles.cardTitle, { color: textPrimary }]}>
                RDD2022 Detection Model
              </Text>
            </View>
            <View style={[styles.onnxBadge, { backgroundColor: surfaceMuted }]}>
              <Text style={[styles.onnxBadgeText, { color: textSecondary }]}>ONNX / PT</Text>
            </View>
          </View>

          <View style={styles.modelSelectorList}>
            {RDD_MODELS.map((model) => {
              const active = model.key === selectedModel;
              return (
                <TouchableOpacity
                  key={model.key}
                  style={[
                    styles.modelOptionCard,
                    {
                      backgroundColor: active ? theme.colors.primary + '12' : surfaceMuted,
                      borderColor: active ? theme.colors.primary : cardBorder,
                    },
                  ]}
                  onPress={() => setSelectedModel(model.key)}
                  activeOpacity={0.85}
                >
                  <View style={styles.modelOptionTop}>
                    <View style={styles.modelOptionTitleRow}>
                      <Text
                        style={[
                          styles.modelOptionName,
                          { color: active ? theme.colors.primary : textPrimary },
                        ]}
                      >
                        {model.name}
                      </Text>
                      <View
                        style={[
                          styles.modelTagPill,
                          { backgroundColor: active ? theme.colors.primary : cardBg },
                        ]}
                      >
                        <Text
                          style={[
                            styles.modelTagText,
                            { color: active ? '#ffffff' : textSecondary },
                          ]}
                        >
                          {model.tag}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.modelSizeText, { color: textSecondary }]}>
                      {model.onnxSizeMb} MB ONNX
                    </Text>
                  </View>
                  <Text style={[styles.modelDescText, { color: textSecondary }]}>
                    {model.description}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Active Model Benchmark & Tensor Specs */}
          <View style={[styles.specBox, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}>
            <View style={styles.specMetricsRow}>
              <View style={styles.specMetricItem}>
                <Text style={[styles.specMetricVal, { color: textPrimary }]}>
                  {activeModelSpec.metrics.map50.toFixed(4)}
                </Text>
                <Text style={[styles.specMetricLbl, { color: textSecondary }]}>mAP@0.5</Text>
              </View>
              <View style={styles.specMetricItem}>
                <Text style={[styles.specMetricVal, { color: textPrimary }]}>
                  {activeModelSpec.metrics.precision.toFixed(4)}
                </Text>
                <Text style={[styles.specMetricLbl, { color: textSecondary }]}>Precision</Text>
              </View>
              <View style={styles.specMetricItem}>
                <Text style={[styles.specMetricVal, { color: textPrimary }]}>
                  {activeModelSpec.metrics.recall.toFixed(4)}
                </Text>
                <Text style={[styles.specMetricLbl, { color: textSecondary }]}>Recall</Text>
              </View>
              <View style={styles.specMetricItem}>
                <Text style={[styles.specMetricVal, { color: textPrimary }]}>
                  {activeModelSpec.metrics.f1.toFixed(4)}
                </Text>
                <Text style={[styles.specMetricLbl, { color: textSecondary }]}>F1 Score</Text>
              </View>
            </View>
            <View style={[styles.specTensorRow, { borderTopColor: cardBorder }]}>
              <Text style={[styles.specTensorText, { color: textSecondary }]}>
                Input: {activeModelSpec.inputTensor} • Output: {activeModelSpec.outputTensor}
              </Text>
              <Text style={[styles.specTensorText, { color: textSecondary }]}>
                Preprocess: 640×640 RGB Letterbox (/255.0 NCHW float32)
              </Text>
            </View>
          </View>
        </View>

        {/* Inference Backend Connection */}
        <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderLeft}>
              <MaterialIcons name="dns" size={20} color={theme.colors.primary} />
              <Text style={[styles.cardTitle, { color: textPrimary }]}>
                ONNX Inference Server
              </Text>
            </View>
            <View
              style={[
                styles.statusPill,
                {
                  backgroundColor: serverStatus.online
                    ? '#16a34a20'
                    : serverStatus.checked
                    ? '#dc262620'
                    : surfaceMuted,
                },
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  {
                    backgroundColor: serverStatus.online
                      ? '#16a34a'
                      : serverStatus.checked
                      ? '#dc2626'
                      : '#71717a',
                  },
                ]}
              />
              <Text
                style={[
                  styles.statusPillText,
                  {
                    color: serverStatus.online
                      ? '#16a34a'
                      : serverStatus.checked
                      ? '#dc2626'
                      : textSecondary,
                  },
                ]}
              >
                {serverStatus.online
                  ? 'CONNECTED'
                  : serverStatus.checked
                  ? 'OFFLINE'
                  : 'READY'}
              </Text>
            </View>
          </View>

          <View style={styles.serverRow}>
            <TextInput
              style={[
                styles.serverInput,
                { backgroundColor: surfaceMuted, borderColor: cardBorder, color: textPrimary },
              ]}
              placeholder="http://192.168.1.12:8000"
              placeholderTextColor={isDark ? '#71717a' : '#9ca3af'}
              value={serverUrl}
              onChangeText={setServerUrl}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity
              style={[styles.connectBtn, isCheckingServer && { opacity: 0.7 }]}
              onPress={handleTestServer}
              disabled={isCheckingServer}
            >
              {isCheckingServer ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Text style={styles.connectBtnText}>Connect</Text>
              )}
            </TouchableOpacity>
          </View>
          <Text style={[styles.serverHint, { color: textSecondary }]}>
            {serverStatus.checked
              ? serverStatus.message
              : 'Start backend with: python "model info and model in binary formate/inference_server.py"'}
          </Text>
        </View>

        {/* Image Input, Threshold Controls & Bounding Box Overlay */}
        <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderLeft}>
              <MaterialIcons name="center-focus-strong" size={20} color={theme.colors.primary} />
              <Text style={[styles.cardTitle, { color: textPrimary }]}>
                Road Image Analysis
              </Text>
            </View>
          </View>

          {/* Image Source Buttons */}
          <View style={styles.sourceBtnRow}>
            <TouchableOpacity
              style={[styles.sourceBtn, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}
              onPress={handlePickFromGallery}
            >
              <MaterialIcons name="photo-library" size={18} color={theme.colors.primary} />
              <Text style={[styles.sourceBtnText, { color: textPrimary }]}>Gallery</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sourceBtn, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}
              onPress={handleCaptureCamera}
            >
              <MaterialIcons name="photo-camera" size={18} color={theme.colors.primary} />
              <Text style={[styles.sourceBtnText, { color: textPrimary }]}>Camera</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sourceBtn, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}
              onPress={() => setReportPickerVisible(true)}
            >
              <MaterialIcons name="collections" size={18} color={theme.colors.primary} />
              <Text style={[styles.sourceBtnText, { color: textPrimary }]}>Reports</Text>
            </TouchableOpacity>
          </View>

          {/* Image Preview with Scaled Bounding Boxes */}
          <View
            onLayout={handlePreviewLayout}
            style={[
              styles.previewFrame,
              {
                backgroundColor: surfaceMuted,
                borderColor: cardBorder,
                height: selectedImageUri ? previewHeight : 180,
              },
            ]}
          >
            {selectedImageUri ? (
              <>
                <Image
                  source={{ uri: selectedImageUri }}
                  style={styles.previewImage}
                  resizeMode="contain"
                />
                {analysisResult &&
                  previewWidth > 0 &&
                  (analysisResult.image_size || imageNaturalSize) &&
                  analysisResult.detections.map((det, idx) => {
                    const imgDims = analysisResult.image_size || imageNaturalSize!;
                    const scaleX = previewWidth / imgDims.width;
                    const scaleY = previewHeight / imgDims.height;
                    const [x1, y1, x2, y2] = det.bbox_xyxy;
                    const left = Math.max(0, x1 * scaleX);
                    const top = Math.max(0, y1 * scaleY);
                    const width = Math.max(12, (x2 - x1) * scaleX);
                    const height = Math.max(12, (y2 - y1) * scaleY);
                    const color = DAMAGE_CLASS_MAP[det.damage_code]?.color || '#FF5050';

                    return (
                      <View
                        key={`${det.damage_code}-${idx}`}
                        style={[
                          styles.bboxOverlay,
                          { left, top, width, height, borderColor: color },
                        ]}
                      >
                        <View style={[styles.bboxTag, { backgroundColor: color }]}>
                          <Text style={styles.bboxTagText}>
                            {det.damage_code} {Math.round(det.confidence * 100)}%
                          </Text>
                        </View>
                      </View>
                    );
                  })}
              </>
            ) : (
              <View style={styles.emptyPreview}>
                <MaterialIcons name="add-photo-alternate" size={38} color={textSecondary} />
                <Text style={[styles.emptyPreviewText, { color: textSecondary }]}>
                  Select a road image (.jpg / .png) to run {activeModelSpec.name} detection
                </Text>
              </View>
            )}
          </View>

          {/* Controls: Confidence, IoU, Max Detections */}
          <View style={styles.controlsGrid}>
            <View style={[styles.controlRow, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.controlLabel, { color: textPrimary }]}>
                  Confidence Threshold
                </Text>
                <Text style={[styles.controlSub, { color: textSecondary }]}>
                  Range 0.10 – 0.90 (default 0.25)
                </Text>
              </View>
              <View style={styles.stepper}>
                <TouchableOpacity
                  style={[styles.stepBtn, { backgroundColor: cardBg, borderColor: cardBorder }]}
                  onPress={() => stepValue(setConfThres, -0.05, 0.1, 0.9)}
                >
                  <MaterialIcons name="remove" size={16} color={textPrimary} />
                </TouchableOpacity>
                <Text style={[styles.stepValue, { color: textPrimary }]}>
                  {confThres.toFixed(2)}
                </Text>
                <TouchableOpacity
                  style={[styles.stepBtn, { backgroundColor: cardBg, borderColor: cardBorder }]}
                  onPress={() => stepValue(setConfThres, 0.05, 0.1, 0.9)}
                >
                  <MaterialIcons name="add" size={16} color={textPrimary} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={[styles.controlRow, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.controlLabel, { color: textPrimary }]}>
                  Overlap / IoU Threshold
                </Text>
                <Text style={[styles.controlSub, { color: textSecondary }]}>
                  NMS box filter 0.20 – 0.80 (default 0.50)
                </Text>
              </View>
              <View style={styles.stepper}>
                <TouchableOpacity
                  style={[styles.stepBtn, { backgroundColor: cardBg, borderColor: cardBorder }]}
                  onPress={() => stepValue(setIouThres, -0.05, 0.2, 0.8)}
                >
                  <MaterialIcons name="remove" size={16} color={textPrimary} />
                </TouchableOpacity>
                <Text style={[styles.stepValue, { color: textPrimary }]}>
                  {iouThres.toFixed(2)}
                </Text>
                <TouchableOpacity
                  style={[styles.stepBtn, { backgroundColor: cardBg, borderColor: cardBorder }]}
                  onPress={() => stepValue(setIouThres, 0.05, 0.2, 0.8)}
                >
                  <MaterialIcons name="add" size={16} color={textPrimary} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={[styles.controlRow, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.controlLabel, { color: textPrimary }]}>
                  Max Detections / Image
                </Text>
                <Text style={[styles.controlSub, { color: textSecondary }]}>
                  Range 10 – 300 (default 100)
                </Text>
              </View>
              <View style={styles.stepper}>
                <TouchableOpacity
                  style={[styles.stepBtn, { backgroundColor: cardBg, borderColor: cardBorder }]}
                  onPress={() => stepValue(setMaxDet, -10, 10, 300, 0)}
                >
                  <MaterialIcons name="remove" size={16} color={textPrimary} />
                </TouchableOpacity>
                <Text style={[styles.stepValue, { color: textPrimary }]}>{maxDet}</Text>
                <TouchableOpacity
                  style={[styles.stepBtn, { backgroundColor: cardBg, borderColor: cardBorder }]}
                  onPress={() => stepValue(setMaxDet, 10, 10, 300, 0)}
                >
                  <MaterialIcons name="add" size={16} color={textPrimary} />
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Damage Class Filter Checkboxes */}
          <Text style={[styles.filterHeading, { color: textPrimary }]}>
            Damage Class Filter (RDD2022)
          </Text>
          <View style={styles.classGrid}>
            {DAMAGE_CLASSES.map((cls) => {
              const checked = enabledClasses.includes(cls.code);
              return (
                <TouchableOpacity
                  key={cls.code}
                  style={[
                    styles.classChip,
                    {
                      backgroundColor: checked ? cls.color + '18' : surfaceMuted,
                      borderColor: checked ? cls.color : cardBorder,
                    },
                  ]}
                  onPress={() => toggleClass(cls.code)}
                  activeOpacity={0.8}
                >
                  <View style={[styles.classColorDot, { backgroundColor: cls.color }]} />
                  <Text style={[styles.classChipText, { color: textPrimary }]}>
                    {cls.code} {cls.shortLabel}
                  </Text>
                  <MaterialIcons
                    name={checked ? 'check-box' : 'check-box-outline-blank'}
                    size={16}
                    color={checked ? cls.color : textSecondary}
                  />
                </TouchableOpacity>
              );
            })}
          </View>

          {analysisError ? <Text style={styles.errorText}>{analysisError}</Text> : null}

          <TouchableOpacity
            style={[styles.runBtn, isAnalyzing && { opacity: 0.7 }]}
            onPress={handleRunAnalysis}
            disabled={isAnalyzing}
            activeOpacity={0.85}
          >
            {isAnalyzing ? (
              <ActivityIndicator color="#ffffff" size="small" />
            ) : (
              <>
                <MaterialIcons name="analytics" size={20} color="#ffffff" />
                <Text style={styles.runBtnText}>
                  Run {activeModelSpec.name} Analysis
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* Model Analysis Results */}
        {analysisResult ? (
          <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.cardHeader}>
              <View style={styles.cardHeaderLeft}>
                <MaterialIcons name="fact-check" size={20} color={theme.colors.tertiary} />
                <Text style={[styles.cardTitle, { color: textPrimary }]}>Detection Results</Text>
              </View>
              <Text style={[styles.latencyText, { color: textSecondary }]}>
                {analysisResult.model_used}
                {analysisResult.inference_ms ? ` • ${analysisResult.inference_ms} ms` : ''}
              </Text>
            </View>

            {analysisResult.detections.length === 0 ? (
              <View style={[styles.noDetBox, { backgroundColor: surfaceMuted }]}>
                <MaterialIcons name="check-circle-outline" size={24} color={theme.colors.tertiary} />
                <Text style={[styles.noDetText, { color: textPrimary }]}>
                  No road damage detected above {confThres.toFixed(2)} confidence.
                </Text>
              </View>
            ) : (
              <View style={styles.detectionList}>
                {analysisResult.detections.map((det, idx) => {
                  const spec = DAMAGE_CLASS_MAP[det.damage_code];
                  const sevColor =
                    det.severity === 'High'
                      ? '#dc2626'
                      : det.severity === 'Medium'
                      ? '#d97706'
                      : '#16a34a';
                  return (
                    <View
                      key={`${det.damage_code}-${idx}`}
                      style={[
                        styles.detectionItem,
                        { backgroundColor: surfaceMuted, borderColor: cardBorder },
                      ]}
                    >
                      <View style={styles.detectionTop}>
                        <View style={styles.detectionTitleRow}>
                          <View
                            style={[
                              styles.classColorDot,
                              { backgroundColor: spec?.color || '#FF5050' },
                            ]}
                          />
                          <Text style={[styles.detectionTitle, { color: textPrimary }]}>
                            {det.damage_type}
                          </Text>
                        </View>
                        <View style={[styles.severityBadge, { backgroundColor: sevColor + '20' }]}>
                          <Text style={[styles.severityText, { color: sevColor }]}>
                            {det.severity.toUpperCase()}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.detectionMetaRow}>
                        <Text style={[styles.detectionMeta, { color: textSecondary }]}>
                          Confidence: {(det.confidence * 100).toFixed(1)}%
                        </Text>
                        <Text style={[styles.detectionMeta, { color: textSecondary }]}>
                          Box: [{det.bbox_xyxy.map((n) => Math.round(n)).join(', ')}]
                        </Text>
                      </View>
                      {det.gps_lat !== null && det.gps_lon !== null ? (
                        <Text style={[styles.detectionGps, { color: theme.colors.primary }]}>
                          EXIF GPS: {det.gps_lat}, {det.gps_lon}
                        </Text>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        ) : null}

        <View style={{ height: 96 }} />
      </ScrollView>

      {/* Pick Photo from Submitted Reports Modal */}
      <Modal
        visible={reportPickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setReportPickerVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: textPrimary }]}>
                Select Reported Road Photo
              </Text>
              <TouchableOpacity onPress={() => setReportPickerVisible(false)}>
                <MaterialIcons name="close" size={22} color={textSecondary} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={styles.modalList}>
              {complaints.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  style={[
                    styles.reportPickRow,
                    { backgroundColor: surfaceMuted, borderColor: cardBorder },
                  ]}
                  onPress={() => {
                    selectImageForAnalysis(c.geoTagImage.uri);
                    setReportPickerVisible(false);
                  }}
                >
                  <Image source={{ uri: c.geoTagImage.uri }} style={styles.reportThumb} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.reportPickTitle, { color: textPrimary }]} numberOfLines={1}>
                      {c.title}
                    </Text>
                    <Text style={[styles.reportPickSub, { color: textSecondary }]} numberOfLines={1}>
                      {c.id} • {c.location.street}
                    </Text>
                  </View>
                  <MaterialIcons name="chevron-right" size={20} color={textSecondary} />
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: theme.spacing.gutter,
    paddingVertical: theme.spacing.spaceSm,
    borderBottomWidth: 1,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: theme.typography.headlineMd.fontSize,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  headerSubtitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    marginTop: 2,
  },
  modelHeaderBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  modelHeaderBadgeText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  rangeScroller: {
    marginTop: 12,
    marginHorizontal: -theme.spacing.gutter,
  },
  rangeContent: {
    paddingHorizontal: theme.spacing.gutter,
    gap: 6,
  },
  rangePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  rangePillActive: {
    backgroundColor: theme.colors.primary,
  },
  rangeText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '600',
  },
  rangeTextActive: {
    color: '#ffffff',
  },
  scrollContent: {
    padding: theme.spacing.gutter,
    gap: 14,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  kpiCard: {
    width: '48.5%',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: 'space-between',
  },
  kpiHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  kpiLabel: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
  },
  kpiIconBox: {
    width: 26,
    height: 26,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kpiValue: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 22,
    fontWeight: '800',
    marginTop: 8,
    letterSpacing: -0.5,
  },
  kpiTrend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  kpiTrendText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '500',
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 16,
    fontWeight: '700',
  },
  onnxBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  onnxBadgeText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '700',
  },
  modelSelectorList: {
    gap: 8,
  },
  modelOptionCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    gap: 4,
  },
  modelOptionTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modelOptionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modelOptionName: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
    fontWeight: '700',
  },
  modelTagPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  modelTagText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '700',
  },
  modelSizeText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
  },
  modelDescText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
  },
  specBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  specMetricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  specMetricItem: {
    alignItems: 'center',
    flex: 1,
  },
  specMetricVal: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
  },
  specMetricLbl: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    marginTop: 2,
  },
  specTensorRow: {
    borderTopWidth: 1,
    paddingTop: 8,
    gap: 2,
  },
  specTensorText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusPillText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '700',
  },
  serverRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  serverInput: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
  },
  connectBtn: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectBtnText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
    color: '#ffffff',
  },
  serverHint: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
  },
  sourceBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sourceBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  sourceBtnText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '600',
  },
  previewFrame: {
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  emptyPreview: {
    alignItems: 'center',
    paddingHorizontal: 20,
    gap: 8,
  },
  emptyPreviewText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    textAlign: 'center',
  },
  bboxOverlay: {
    position: 'absolute',
    borderWidth: 2,
    borderRadius: 3,
  },
  bboxTag: {
    position: 'absolute',
    top: -18,
    left: -2,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 3,
  },
  bboxTagText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '700',
    color: '#000000',
  },
  controlsGrid: {
    gap: 8,
  },
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  controlLabel: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '600',
  },
  controlSub: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepValue: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
    minWidth: 36,
    textAlign: 'center',
  },
  filterHeading: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
    marginTop: 2,
  },
  classGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  classChip: {
    width: '48.5%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  classColorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  classChipText: {
    flex: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
  },
  errorText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    color: theme.colors.error,
  },
  runBtn: {
    height: 48,
    borderRadius: 12,
    backgroundColor: theme.colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  runBtnText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 15,
    fontWeight: '700',
    color: '#ffffff',
  },
  latencyText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
  },
  noDetBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
  },
  noDetText: {
    flex: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
  },
  detectionList: {
    gap: 8,
  },
  detectionItem: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 6,
  },
  detectionTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  detectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  detectionTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
  },
  severityBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  severityText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '800',
  },
  detectionMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  detectionMeta: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
  },
  detectionGps: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    maxHeight: '70%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    padding: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 16,
    fontWeight: '700',
  },
  modalList: {
    gap: 8,
    paddingBottom: 24,
  },
  reportPickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  reportThumb: {
    width: 48,
    height: 48,
    borderRadius: 8,
  },
  reportPickTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '600',
  },
  reportPickSub: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    marginTop: 2,
  },
});
