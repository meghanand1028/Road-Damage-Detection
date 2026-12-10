import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  LayoutChangeEvent,
  Modal,
  ScrollView,
  Share,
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
  AnalysisSection,
  analyzeRoadImage,
  autoConnectModelEngine,
  buildWrittenSectionSummary,
  cacheImageBase64,
  checkServerHealth,
  DAMAGE_CLASS_MAP,
  DAMAGE_CLASSES,
  DamageCode,
  getNextDefaultSectionName,
  loadAnalysisSections,
  ModelKey,
  RDD_MODELS,
  saveAnalysisSections,
  saveServerUrl,
  SectionImageItem,
  summarizeSection,
} from '../services/modelAnalysisService';

type TimeRange = 'all' | '7d' | '30d' | '90d';
type SectionItemFilter = 'all' | 'potholes' | 'high' | 'clean' | 'pending';

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function AdminAnalyticsScreen() {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();

  // Live complaints & range filter
  const [selectedRange, setSelectedRange] = useState<TimeRange>('all');
  const [complaints, setComplaints] = useState<Complaint[]>(complaintsStore.getComplaints());

  // Model & inference config (0.15 default calibrated for 5-epoch starter weights)
  const [selectedModel, setSelectedModel] = useState<ModelKey>('yolov5m');
  const [confThres, setConfThres] = useState<number>(0.15);
  const [iouThres, setIouThres] = useState<number>(0.5);
  const [maxDet, setMaxDet] = useState<number>(100);
  const [enabledClasses, setEnabledClasses] = useState<DamageCode[]>([
    'D00',
    'D10',
    'D20',
    'D40',
  ]);
  const [showSettings, setShowSettings] = useState(false);

  // Auto-connected ONNX engine state (no server prompt clutter on main screen)
  const [engineUrl, setEngineUrl] = useState<string>('');
  const [engineOnline, setEngineOnline] = useState<boolean>(false);
  const [isConnectingEngine, setIsConnectingEngine] = useState<boolean>(true);
  const [endpointModalVisible, setEndpointModalVisible] = useState(false);
  const [endpointDraft, setEndpointDraft] = useState('');

  // Sections state
  const [sections, setSections] = useState<AnalysisSection[]>([]);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [newSectionName, setNewSectionName] = useState('');
  const [sectionFilter, setSectionFilter] = useState<SectionItemFilter>('all');
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [previewWidth, setPreviewWidth] = useState<number>(0);

  // Rename modal state
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string } | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Multi-select reported photos modal
  const [reportPickerVisible, setReportPickerVisible] = useState(false);
  const [selectedReportIds, setSelectedReportIds] = useState<string[]>([]);

  // Batch analysis progress
  const [batchProgress, setBatchProgress] = useState<{
    running: boolean;
    current: number;
    total: number;
    currentName: string;
  }>({ running: false, current: 0, total: 0, currentName: '' });
  const [batchError, setBatchError] = useState<string | null>(null);

  const connectModelEngine = async (customUrl?: string) => {
    setIsConnectingEngine(true);
    const res = await autoConnectModelEngine(customUrl);
    setEngineUrl(res.url);
    setEngineOnline(res.online);
    setIsConnectingEngine(false);
    return res;
  };

  useEffect(() => {
    const unsub = complaintsStore.subscribe(() => {
      setComplaints([...complaintsStore.getComplaints()]);
    });
    loadAnalysisSections().then((loaded) => setSections(loaded));
    connectModelEngine();
    return unsub;
  }, []);

  const updateSections = (updater: (prev: AnalysisSection[]) => AnalysisSection[]) => {
    setSections((prev) => {
      const next = updater(prev);
      saveAnalysisSections(next);
      return next;
    });
  };

  const activeSection = useMemo(
    () => sections.find((s) => s.id === activeSectionId) || null,
    [sections, activeSectionId]
  );

  // Filter complaints genuinely by timestamp
  const filteredComplaints = useMemo(() => {
    if (selectedRange === 'all') return complaints;
    const days = selectedRange === '7d' ? 7 : selectedRange === '30d' ? 30 : 90;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return complaints.filter((c) => {
      const ts = Date.parse(c.timestamp);
      return Number.isFinite(ts) ? ts >= cutoff : true;
    });
  }, [complaints, selectedRange]);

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

  const activeModelSpec = RDD_MODELS.find((m) => m.key === selectedModel) || RDD_MODELS[0];

  const cardBg = isDark ? '#09090b' : '#ffffff';
  const cardBorder = isDark ? '#27272a' : '#e4e4e7';
  const surfaceMuted = isDark ? '#18181b' : '#f4f4f5';
  const textPrimary = isDark ? '#ffffff' : '#09090b';
  const textSecondary = isDark ? '#a1a1aa' : '#52525b';

  const defaultSectionPlaceholder = getNextDefaultSectionName(sections);

  const handleCreateAndEnterSection = () => {
    const trimmed = newSectionName.trim();
    const name = trimmed || getNextDefaultSectionName(sections);
    const now = new Date().toISOString();
    const created: AnalysisSection = {
      id: createId('sec'),
      name,
      createdAt: now,
      updatedAt: now,
      modelKey: selectedModel,
      items: [],
    };
    updateSections((prev) => [created, ...prev]);
    setNewSectionName('');
    setSectionFilter('all');
    setExpandedItemId(null);
    setBatchError(null);
    setActiveSectionId(created.id);
  };

  const handleEnterSection = (section: AnalysisSection) => {
    setSelectedModel(section.modelKey || 'yolov5m');
    setSectionFilter('all');
    setExpandedItemId(section.items[0]?.id || null);
    setBatchError(null);
    setActiveSectionId(section.id);
  };

  const handleExitSection = () => {
    if (batchProgress.running) {
      Alert.alert(
        'Analysis Running',
        'Batch image analysis is currently in progress. Please wait for it to finish.'
      );
      return;
    }
    setActiveSectionId(null);
    setExpandedItemId(null);
    setBatchError(null);
  };

  const handleDeleteSection = (section: AnalysisSection) => {
    Alert.alert(
      'Delete Section',
      `Delete "${section.name}" and its ${section.items.length} image results?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            if (activeSectionId === section.id) {
              setActiveSectionId(null);
            }
            updateSections((prev) => prev.filter((s) => s.id !== section.id));
          },
        },
      ]
    );
  };

  const handleSaveRename = () => {
    if (!renameTarget) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    updateSections((prev) =>
      prev.map((s) =>
        s.id === renameTarget.id ? { ...s, name: trimmed, updatedAt: new Date().toISOString() } : s
      )
    );
    setRenameTarget(null);
  };

  const appendItemsToActiveSection = (newItems: SectionImageItem[]) => {
    if (!activeSectionId || newItems.length === 0) return;
    updateSections((prev) =>
      prev.map((s) =>
        s.id === activeSectionId
          ? {
              ...s,
              updatedAt: new Date().toISOString(),
              items: [...s.items, ...newItems],
            }
          : s
      )
    );
    setBatchError(null);
  };

  const handlePickMultipleFromGallery = async () => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Needed', 'Allow photo library access to select road images.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 0,
        quality: 0.85,
        base64: true,
        exif: true,
      });
      if (!res.canceled && res.assets && res.assets.length > 0) {
        const mapped: SectionImageItem[] = res.assets.map((asset, idx) => {
          cacheImageBase64(asset.uri, asset.base64);
          return {
            id: createId(`img-${idx}`),
            uri: asset.uri,
            filename: asset.fileName || asset.uri.split('/').pop() || `Road_Image_${idx + 1}.jpg`,
            naturalSize:
              asset.width && asset.height ? { width: asset.width, height: asset.height } : undefined,
          };
        });
        appendItemsToActiveSection(mapped);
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
        quality: 0.85,
        base64: true,
        exif: true,
      });
      if (!res.canceled && res.assets && res.assets.length > 0) {
        const asset = res.assets[0];
        cacheImageBase64(asset.uri, asset.base64);
        appendItemsToActiveSection([
          {
            id: createId('cam'),
            uri: asset.uri,
            filename: asset.fileName || `Camera_${new Date().toISOString().slice(11, 19)}.jpg`,
            naturalSize:
              asset.width && asset.height
                ? { width: asset.width, height: asset.height }
                : undefined,
          },
        ]);
      }
    } catch {
      Alert.alert('Camera Error', 'Unable to open camera.');
    }
  };

  const handleAddSelectedReports = () => {
    if (selectedReportIds.length === 0) {
      setReportPickerVisible(false);
      return;
    }
    const chosen = complaints.filter((c) => selectedReportIds.includes(c.id));
    const mapped: SectionImageItem[] = chosen.map((c) => ({
      id: createId(`rep-${c.id}`),
      uri: c.geoTagImage.uri,
      filename: `${c.id} • ${c.category}`,
    }));
    appendItemsToActiveSection(mapped);
    setSelectedReportIds([]);
    setReportPickerVisible(false);
  };

  const handleRemoveImageFromSection = (itemId: string) => {
    if (!activeSectionId || batchProgress.running) return;
    updateSections((prev) =>
      prev.map((s) =>
        s.id === activeSectionId
          ? {
              ...s,
              updatedAt: new Date().toISOString(),
              items: s.items.filter((i) => i.id !== itemId),
            }
          : s
      )
    );
    if (expandedItemId === itemId) {
      setExpandedItemId(null);
    }
  };

  const runBatchOnItems = async (targetItems: SectionImageItem[]) => {
    if (!activeSection || targetItems.length === 0) return;
    if (enabledClasses.length === 0) {
      setBatchError('Select at least one damage class filter (D00–D40).');
      return;
    }

    setBatchError(null);
    setBatchProgress({
      running: true,
      current: 0,
      total: targetItems.length,
      currentName: targetItems[0].filename,
    });

    // Auto-resolve active local model runner if needed
    let resolvedUrl = engineUrl;
    if (!engineOnline || !resolvedUrl) {
      const conn = await connectModelEngine();
      resolvedUrl = conn.url;
      if (!conn.online) {
        setBatchProgress({ running: false, current: 0, total: 0, currentName: '' });
        setBatchError(
          'Local AI model engine is offline. Start the app with `npm start` on your PC so the binary models can process images.'
        );
        return;
      }
    }

    const sectionId = activeSection.id;
    let hadSuccess = false;
    let firstError: string | null = null;

    for (let i = 0; i < targetItems.length; i += 1) {
      const item = targetItems[i];
      setBatchProgress({
        running: true,
        current: i + 1,
        total: targetItems.length,
        currentName: item.filename,
      });

      try {
        const result = await analyzeRoadImage({
          serverUrl: resolvedUrl,
          imageUri: item.uri,
          modelName: selectedModel,
          confThres,
          iouThres,
          maxDet,
          enabledClasses,
        });
        hadSuccess = true;
        updateSections((prev) =>
          prev.map((s) =>
            s.id === sectionId
              ? {
                  ...s,
                  modelKey: selectedModel,
                  updatedAt: new Date().toISOString(),
                  items: s.items.map((it) =>
                    it.id === item.id
                      ? {
                          ...it,
                          result,
                          naturalSize: result.image_size || it.naturalSize,
                          error: undefined,
                          analyzedAt: new Date().toISOString(),
                        }
                      : it
                  ),
                }
              : s
          )
        );
      } catch (err: any) {
        const msg = err?.message || 'Model analysis failed';
        if (!firstError) firstError = msg;
        updateSections((prev) =>
          prev.map((s) =>
            s.id === sectionId
              ? {
                  ...s,
                  updatedAt: new Date().toISOString(),
                  items: s.items.map((it) =>
                    it.id === item.id ? { ...it, error: msg } : it
                  ),
                }
              : s
          )
        );
      }
    }

    setBatchProgress({ running: false, current: 0, total: 0, currentName: '' });
    if (hadSuccess) {
      setEngineOnline(true);
    } else if (firstError) {
      setBatchError(firstError);
      setEngineOnline(false);
    }
  };

  const handleSaveCustomEndpoint = async () => {
    const cleaned = endpointDraft.trim();
    if (!cleaned) return;
    const saved = await saveServerUrl(cleaned);
    const status = await checkServerHealth(saved);
    setEngineUrl(saved);
    setEngineOnline(status.online);
    setEndpointModalVisible(false);
    if (!status.online) {
      Alert.alert('Engine Unreachable', status.message);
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

  const activeSummary = useMemo(
    () => (activeSection ? summarizeSection(activeSection) : null),
    [activeSection]
  );

  const writtenSummary = useMemo(
    () => (activeSection ? buildWrittenSectionSummary(activeSection) : null),
    [activeSection]
  );

  const filteredSectionItems = useMemo(() => {
    if (!activeSection) return [];
    return activeSection.items.filter((item) => {
      if (sectionFilter === 'all') return true;
      if (sectionFilter === 'pending') return !item.result;
      if (!item.result) return false;
      const dets = item.result.detections;
      if (sectionFilter === 'potholes') {
        return dets.some((d) => d.damage_code === 'D40');
      }
      if (sectionFilter === 'high') {
        return dets.some((d) => d.severity === 'High');
      }
      if (sectionFilter === 'clean') {
        return dets.length === 0;
      }
      return true;
    });
  }, [activeSection, sectionFilter]);

  const handlePreviewLayout = (e: LayoutChangeEvent) => {
    setPreviewWidth(e.nativeEvent.layout.width);
  };

  const renderModelSelector = (compact = false) => (
    <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
      <View style={styles.cardHeader}>
        <View style={styles.cardHeaderLeft}>
          <MaterialIcons name="hub" size={20} color={theme.colors.primary} />
          <Text style={[styles.cardTitle, { color: textPrimary }]} numberOfLines={1}>
            Detection Model
          </Text>
        </View>
        <TouchableOpacity
          style={[
            styles.enginePill,
            {
              backgroundColor: engineOnline
                ? '#16a34a18'
                : isConnectingEngine
                ? surfaceMuted
                : '#f59e0b18',
            },
          ]}
          onPress={() => connectModelEngine()}
          onLongPress={() => {
            setEndpointDraft(engineUrl);
            setEndpointModalVisible(true);
          }}
        >
          <View
            style={[
              styles.engineDot,
              {
                backgroundColor: engineOnline
                  ? '#16a34a'
                  : isConnectingEngine
                  ? '#71717a'
                  : '#d97706',
              },
            ]}
          />
          <Text
            style={[
              styles.enginePillText,
              {
                color: engineOnline
                  ? '#16a34a'
                  : isConnectingEngine
                  ? textSecondary
                  : '#b45309',
              },
            ]}
            numberOfLines={1}
          >
            {isConnectingEngine ? 'Connecting' : engineOnline ? 'Model Ready' : 'Tap to Retry'}
          </Text>
        </TouchableOpacity>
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
                <View style={styles.modelOptionLeft}>
                  <Text
                    style={[
                      styles.modelOptionName,
                      { color: active ? theme.colors.primary : textPrimary },
                    ]}
                    numberOfLines={1}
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
                      numberOfLines={1}
                    >
                      {model.tag}
                    </Text>
                  </View>
                </View>
                <Text style={[styles.modelSizeText, { color: textSecondary }]} numberOfLines={1}>
                  {model.onnxSizeMb} MB
                </Text>
              </View>
              {!compact ? (
                <Text style={[styles.modelDescText, { color: textSecondary }]} numberOfLines={2}>
                  {model.description}
                </Text>
              ) : null}
            </TouchableOpacity>
          );
        })}
      </View>

      {!compact ? (
        <View style={[styles.specBox, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}>
          <View style={styles.specMetricsRow}>
            <View style={styles.specMetricItem}>
              <Text style={[styles.specMetricVal, { color: textPrimary }]} numberOfLines={1}>
                {activeModelSpec.metrics.map50.toFixed(4)}
              </Text>
              <Text style={[styles.specMetricLbl, { color: textSecondary }]} numberOfLines={1}>
                mAP@0.5
              </Text>
            </View>
            <View style={styles.specMetricItem}>
              <Text style={[styles.specMetricVal, { color: textPrimary }]} numberOfLines={1}>
                {activeModelSpec.metrics.precision.toFixed(4)}
              </Text>
              <Text style={[styles.specMetricLbl, { color: textSecondary }]} numberOfLines={1}>
                Precision
              </Text>
            </View>
            <View style={styles.specMetricItem}>
              <Text style={[styles.specMetricVal, { color: textPrimary }]} numberOfLines={1}>
                {activeModelSpec.metrics.recall.toFixed(4)}
              </Text>
              <Text style={[styles.specMetricLbl, { color: textSecondary }]} numberOfLines={1}>
                Recall
              </Text>
            </View>
            <View style={styles.specMetricItem}>
              <Text style={[styles.specMetricVal, { color: textPrimary }]} numberOfLines={1}>
                {activeModelSpec.metrics.f1.toFixed(4)}
              </Text>
              <Text style={[styles.specMetricLbl, { color: textSecondary }]} numberOfLines={1}>
                F1 Score
              </Text>
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );

  return (
    <View
      style={[
        styles.container,
        { paddingTop: insets.top, backgroundColor: isDark ? '#000000' : '#f8fafc' },
      ]}
    >
      {/* Top Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: isDark ? '#000000' : '#ffffff', borderBottomColor: cardBorder },
        ]}
      >
        {activeSection ? (
          <View style={styles.activeSectionHeader}>
            <TouchableOpacity
              style={[
                styles.exitSectionBtn,
                { backgroundColor: surfaceMuted, borderColor: cardBorder },
              ]}
              onPress={handleExitSection}
              activeOpacity={0.85}
            >
              <MaterialIcons name="arrow-back" size={18} color={textPrimary} />
              <Text style={[styles.exitSectionText, { color: textPrimary }]}>Exit</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.activeSectionTitleWrap}
              onPress={() => {
                setRenameTarget({ id: activeSection.id, name: activeSection.name });
                setRenameDraft(activeSection.name);
              }}
            >
              <Text
                style={[styles.activeSectionTitle, { color: textPrimary }]}
                numberOfLines={1}
                ellipsizeMode="tail"
              >
                {activeSection.name}
              </Text>
              <MaterialIcons name="edit" size={15} color={theme.colors.primary} />
            </TouchableOpacity>

            <View
              style={[styles.modelHeaderBadge, { backgroundColor: theme.colors.primary + '15' }]}
            >
              <Text style={styles.modelHeaderBadgeText} numberOfLines={1}>
                {activeSection.items.length} imgs
              </Text>
            </View>
          </View>
        ) : (
          <>
            <View style={styles.headerTop}>
              <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                <Text style={[styles.headerTitle, { color: textPrimary }]} numberOfLines={1}>
                  Civic Road Analytics
                </Text>
                <Text style={[styles.headerSubtitle, { color: textSecondary }]} numberOfLines={1}>
                  Live Metrics & Section-Wise Model Analysis
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.modelHeaderBadge, { backgroundColor: theme.colors.primary + '15' }]}
                onPress={() => {
                  setEndpointDraft(engineUrl);
                  setEndpointModalVisible(true);
                }}
              >
                <View
                  style={[
                    styles.engineDot,
                    { backgroundColor: engineOnline ? '#16a34a' : '#d97706' },
                  ]}
                />
                <Text style={styles.modelHeaderBadgeText} numberOfLines={1}>
                  {activeModelSpec.name}
                </Text>
              </TouchableOpacity>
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
                    numberOfLines={1}
                  >
                    {r.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </>
        )}
      </View>

      {!activeSection ? (
        /* ════════════════════════════════════════════════════════════════════
           SECTIONS HUB
           ════════════════════════════════════════════════════════════════════ */
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Top 4 Live KPI Cards */}
          <View style={styles.kpiGrid}>
            <View style={[styles.kpiCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
              <View style={styles.kpiHeader}>
                <Text style={[styles.kpiLabel, { color: textSecondary }]} numberOfLines={1}>
                  Total Reports
                </Text>
                <View style={[styles.kpiIconBox, { backgroundColor: theme.colors.errorContainer }]}>
                  <MaterialIcons name="warning" size={15} color={theme.colors.onErrorContainer} />
                </View>
              </View>
              <Text style={[styles.kpiValue, { color: textPrimary }]} numberOfLines={1}>
                {totalDetected}
              </Text>
              <View style={styles.kpiTrend}>
                <MaterialIcons name="priority-high" size={13} color={theme.colors.error} />
                <Text
                  style={[styles.kpiTrendText, { color: theme.colors.error }]}
                  numberOfLines={1}
                >
                  {criticalCount} Critical
                </Text>
              </View>
            </View>

            <View style={[styles.kpiCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
              <View style={styles.kpiHeader}>
                <Text style={[styles.kpiLabel, { color: textSecondary }]} numberOfLines={1}>
                  Pending Review
                </Text>
                <View
                  style={[styles.kpiIconBox, { backgroundColor: theme.colors.secondaryContainer }]}
                >
                  <MaterialIcons
                    name="hourglass-top"
                    size={15}
                    color={theme.colors.onSecondaryContainer}
                  />
                </View>
              </View>
              <Text style={[styles.kpiValue, { color: textPrimary }]} numberOfLines={1}>
                {pendingCount}
              </Text>
              <View style={styles.kpiTrend}>
                <MaterialIcons name="inbox" size={13} color={textSecondary} />
                <Text style={[styles.kpiTrendText, { color: textSecondary }]} numberOfLines={1}>
                  Awaiting dispatch
                </Text>
              </View>
            </View>

            <View style={[styles.kpiCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
              <View style={styles.kpiHeader}>
                <Text style={[styles.kpiLabel, { color: textSecondary }]} numberOfLines={1}>
                  In Progress
                </Text>
                <View
                  style={[styles.kpiIconBox, { backgroundColor: theme.colors.tertiaryContainer }]}
                >
                  <MaterialIcons
                    name="engineering"
                    size={15}
                    color={theme.colors.onTertiaryContainer}
                  />
                </View>
              </View>
              <Text style={[styles.kpiValue, { color: textPrimary }]} numberOfLines={1}>
                {inProgressCount}
              </Text>
              <View style={styles.kpiTrend}>
                <MaterialIcons name="construction" size={13} color={theme.colors.primary} />
                <Text style={[styles.kpiTrendText, { color: textSecondary }]} numberOfLines={1}>
                  Assigned / Active
                </Text>
              </View>
            </View>

            <View style={[styles.kpiCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
              <View style={styles.kpiHeader}>
                <Text style={[styles.kpiLabel, { color: textSecondary }]} numberOfLines={1}>
                  Resolution Rate
                </Text>
                <View style={[styles.kpiIconBox, { backgroundColor: theme.colors.primaryFixed }]}>
                  <MaterialIcons name="verified" size={15} color={theme.colors.onPrimaryFixed} />
                </View>
              </View>
              <Text style={[styles.kpiValue, { color: textPrimary }]} numberOfLines={1}>
                {resolutionRate}%
              </Text>
              <View style={styles.kpiTrend}>
                <MaterialIcons name="check-circle" size={13} color={theme.colors.tertiary} />
                <Text
                  style={[styles.kpiTrendText, { color: theme.colors.tertiary }]}
                  numberOfLines={1}
                >
                  {resolvedCount} resolved
                </Text>
              </View>
            </View>
          </View>

          {/* Create New Analysis Section */}
          <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.cardHeader}>
              <View style={styles.cardHeaderLeft}>
                <MaterialIcons name="create-new-folder" size={20} color={theme.colors.primary} />
                <Text style={[styles.cardTitle, { color: textPrimary }]} numberOfLines={1}>
                  New Analysis Section
                </Text>
              </View>
            </View>
            <Text style={[styles.sectionHelpText, { color: textSecondary }]}>
              Analyze 10–11+ road images together in one section so pothole & crack outputs stay grouped. Leave blank for "{defaultSectionPlaceholder}".
            </Text>

            <TextInput
              style={[
                styles.sectionNameInput,
                { backgroundColor: surfaceMuted, borderColor: cardBorder, color: textPrimary },
              ]}
              placeholder={`Default: ${defaultSectionPlaceholder}`}
              placeholderTextColor={isDark ? '#71717a' : '#9ca3af'}
              value={newSectionName}
              onChangeText={setNewSectionName}
            />

            <TouchableOpacity
              style={styles.runBtn}
              onPress={handleCreateAndEnterSection}
              activeOpacity={0.85}
            >
              <MaterialIcons name="login" size={20} color="#ffffff" />
              <Text style={styles.runBtnText}>Create & Enter Section</Text>
            </TouchableOpacity>
          </View>

          {/* Saved Sections List */}
          <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.cardHeader}>
              <View style={styles.cardHeaderLeft}>
                <MaterialIcons name="folder-copy" size={20} color={theme.colors.primary} />
                <Text style={[styles.cardTitle, { color: textPrimary }]} numberOfLines={1}>
                  Analysis Sections ({sections.length})
                </Text>
              </View>
            </View>

            {sections.length === 0 ? (
              <View style={[styles.emptySectionBox, { backgroundColor: surfaceMuted }]}>
                <MaterialIcons name="layers" size={32} color={textSecondary} />
                <Text style={[styles.emptySectionTitle, { color: textPrimary }]}>
                  No Analysis Sections Yet
                </Text>
                <Text style={[styles.emptySectionSub, { color: textSecondary }]}>
                  Create "{defaultSectionPlaceholder}" above to analyze batch road photos.
                </Text>
              </View>
            ) : (
              <View style={styles.sectionsList}>
                {sections.map((section) => {
                  const summary = summarizeSection(section);
                  const modelName =
                    RDD_MODELS.find((m) => m.key === section.modelKey)?.name || 'YOLOv5m';
                  return (
                    <View
                      key={section.id}
                      style={[
                        styles.sectionCard,
                        { backgroundColor: surfaceMuted, borderColor: cardBorder },
                      ]}
                    >
                      <View style={styles.sectionCardTop}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            style={[styles.sectionCardTitle, { color: textPrimary }]}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                          >
                            {section.name}
                          </Text>
                          <Text
                            style={[styles.sectionCardMeta, { color: textSecondary }]}
                            numberOfLines={1}
                          >
                            {modelName} • {new Date(section.updatedAt).toLocaleDateString()}
                          </Text>
                        </View>
                        <View style={styles.sectionIconActions}>
                          <TouchableOpacity
                            style={[
                              styles.iconMiniBtn,
                              { backgroundColor: cardBg, borderColor: cardBorder },
                            ]}
                            onPress={() => {
                              setRenameTarget({ id: section.id, name: section.name });
                              setRenameDraft(section.name);
                            }}
                          >
                            <MaterialIcons name="edit" size={16} color={textSecondary} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.iconMiniBtn,
                              { backgroundColor: cardBg, borderColor: cardBorder },
                            ]}
                            onPress={() => handleDeleteSection(section)}
                          >
                            <MaterialIcons
                              name="delete-outline"
                              size={16}
                              color={theme.colors.error}
                            />
                          </TouchableOpacity>
                        </View>
                      </View>

                      <View style={styles.sectionMetricsGrid}>
                        <View style={[styles.sectionMetricPill, { backgroundColor: cardBg }]}>
                          <Text style={[styles.sectionMetricVal, { color: textPrimary }]}>
                            {summary.imageCount}
                          </Text>
                          <Text style={[styles.sectionMetricLbl, { color: textSecondary }]} numberOfLines={1}>
                            Images
                          </Text>
                        </View>
                        <View style={[styles.sectionMetricPill, { backgroundColor: cardBg }]}>
                          <Text style={[styles.sectionMetricVal, { color: '#d97706' }]}>
                            {summary.potholeCount}
                          </Text>
                          <Text style={[styles.sectionMetricLbl, { color: textSecondary }]} numberOfLines={1}>
                            Potholes
                          </Text>
                        </View>
                        <View style={[styles.sectionMetricPill, { backgroundColor: cardBg }]}>
                          <Text style={[styles.sectionMetricVal, { color: theme.colors.primary }]}>
                            {summary.totalDefects}
                          </Text>
                          <Text style={[styles.sectionMetricLbl, { color: textSecondary }]} numberOfLines={1}>
                            Defects
                          </Text>
                        </View>
                        <View style={[styles.sectionMetricPill, { backgroundColor: cardBg }]}>
                          <Text style={[styles.sectionMetricVal, { color: theme.colors.error }]}>
                            {summary.highCount}
                          </Text>
                          <Text style={[styles.sectionMetricLbl, { color: textSecondary }]} numberOfLines={1}>
                            High Sev
                          </Text>
                        </View>
                      </View>

                      <TouchableOpacity
                        style={styles.enterSectionBtn}
                        onPress={() => handleEnterSection(section)}
                        activeOpacity={0.85}
                      >
                        <Text style={styles.enterSectionText}>Enter Section</Text>
                        <MaterialIcons name="arrow-forward" size={17} color="#ffffff" />
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {renderModelSelector(false)}

          <View style={{ height: 96 }} />
        </ScrollView>
      ) : (
        /* ════════════════════════════════════════════════════════════════════
           INSIDE ACTIVE SECTION
           ════════════════════════════════════════════════════════════════════ */
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Section Output Summary (2x2 clean grid — zero overflow) */}
          {activeSummary ? (
            <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
              <View style={styles.cardHeader}>
                <View style={styles.cardHeaderLeft}>
                  <MaterialIcons name="summarize" size={20} color={theme.colors.primary} />
                  <Text style={[styles.cardTitle, { color: textPrimary }]} numberOfLines={1}>
                    Section Summary
                  </Text>
                </View>
                <Text style={[styles.latencyText, { color: textSecondary }]} numberOfLines={1}>
                  {activeSummary.analyzedCount}/{activeSummary.imageCount} analyzed
                </Text>
              </View>

              <View style={styles.summaryGrid2x2}>
                <View style={[styles.summaryBox2x2, { backgroundColor: surfaceMuted }]}>
                  <Text style={[styles.summaryVal, { color: textPrimary }]}>
                    {activeSummary.imageCount}
                  </Text>
                  <Text style={[styles.summaryLbl, { color: textSecondary }]} numberOfLines={1}>
                    Total Images
                  </Text>
                </View>
                <View style={[styles.summaryBox2x2, { backgroundColor: '#FFBE0020' }]}>
                  <Text style={[styles.summaryVal, { color: '#d97706' }]}>
                    {activeSummary.potholeCount}
                  </Text>
                  <Text style={[styles.summaryLbl, { color: '#b45309' }]} numberOfLines={1}>
                    Potholes (D40)
                  </Text>
                </View>
                <View style={[styles.summaryBox2x2, { backgroundColor: surfaceMuted }]}>
                  <Text style={[styles.summaryVal, { color: theme.colors.primary }]}>
                    {activeSummary.totalDefects}
                  </Text>
                  <Text style={[styles.summaryLbl, { color: textSecondary }]} numberOfLines={1}>
                    All Defects
                  </Text>
                </View>
                <View style={[styles.summaryBox2x2, { backgroundColor: '#dc262615' }]}>
                  <Text style={[styles.summaryVal, { color: '#dc2626' }]}>
                    {activeSummary.highCount}
                  </Text>
                  <Text style={[styles.summaryLbl, { color: '#dc2626' }]} numberOfLines={1}>
                    High Severity
                  </Text>
                </View>
              </View>

              <View style={styles.classSummaryRow}>
                {DAMAGE_CLASSES.map((cls) => (
                  <View
                    key={cls.code}
                    style={[
                      styles.classSummaryChip,
                      { backgroundColor: surfaceMuted, borderColor: cardBorder },
                    ]}
                  >
                    <View style={[styles.classColorDot, { backgroundColor: cls.color }]} />
                    <Text style={[styles.classSummaryText, { color: textPrimary }]} numberOfLines={1}>
                      {cls.code} {cls.shortLabel}: {activeSummary.classCounts[cls.code]}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {/* Add Images & Run Batch Analysis */}
          <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.cardHeader}>
              <View style={styles.cardHeaderLeft}>
                <MaterialIcons name="add-photo-alternate" size={20} color={theme.colors.primary} />
                <Text style={[styles.cardTitle, { color: textPrimary }]} numberOfLines={1}>
                  Add Road Images
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.settingsToggleBtn, { backgroundColor: surfaceMuted }]}
                onPress={() => setShowSettings((s) => !s)}
              >
                <MaterialIcons name="tune" size={15} color={theme.colors.primary} />
                <Text style={styles.settingsToggleText} numberOfLines={1}>
                  {showSettings ? 'Hide Config' : 'Config'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.sourceBtnRow}>
              <TouchableOpacity
                style={[styles.sourceBtn, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}
                onPress={handlePickMultipleFromGallery}
                disabled={batchProgress.running}
              >
                <MaterialIcons name="photo-library" size={18} color={theme.colors.primary} />
                <Text style={[styles.sourceBtnText, { color: textPrimary }]} numberOfLines={1}>
                  Gallery
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.sourceBtn, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}
                onPress={handleCaptureCamera}
                disabled={batchProgress.running}
              >
                <MaterialIcons name="photo-camera" size={18} color={theme.colors.primary} />
                <Text style={[styles.sourceBtnText, { color: textPrimary }]} numberOfLines={1}>
                  Camera
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.sourceBtn, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}
                onPress={() => {
                  setSelectedReportIds([]);
                  setReportPickerVisible(true);
                }}
                disabled={batchProgress.running}
              >
                <MaterialIcons name="collections" size={18} color={theme.colors.primary} />
                <Text style={[styles.sourceBtnText, { color: textPrimary }]} numberOfLines={1}>
                  Reports
                </Text>
              </TouchableOpacity>
            </View>

            {showSettings ? (
              <View style={styles.settingsDrawer}>
                {renderModelSelector(true)}

                <View style={styles.controlsGrid}>
                  <View
                    style={[
                      styles.controlRow,
                      { backgroundColor: surfaceMuted, borderColor: cardBorder },
                    ]}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.controlLabel, { color: textPrimary }]} numberOfLines={1}>
                        Confidence Threshold
                      </Text>
                      <Text style={[styles.controlSub, { color: textSecondary }]} numberOfLines={1}>
                        0.05 – 0.90 (0.15 for starter weights)
                      </Text>
                    </View>
                    <View style={styles.stepper}>
                      <TouchableOpacity
                        style={[styles.stepBtn, { backgroundColor: cardBg, borderColor: cardBorder }]}
                        onPress={() => stepValue(setConfThres, -0.05, 0.05, 0.9)}
                      >
                        <MaterialIcons name="remove" size={16} color={textPrimary} />
                      </TouchableOpacity>
                      <Text style={[styles.stepValue, { color: textPrimary }]}>
                        {confThres.toFixed(2)}
                      </Text>
                      <TouchableOpacity
                        style={[styles.stepBtn, { backgroundColor: cardBg, borderColor: cardBorder }]}
                        onPress={() => stepValue(setConfThres, 0.05, 0.05, 0.9)}
                      >
                        <MaterialIcons name="add" size={16} color={textPrimary} />
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={styles.presetRow}>
                    {[0.1, 0.15, 0.25, 0.45].map((preset) => (
                      <TouchableOpacity
                        key={preset}
                        style={[
                          styles.presetPill,
                          { backgroundColor: surfaceMuted, borderColor: cardBorder },
                          Math.abs(confThres - preset) < 0.005 && styles.presetPillActive,
                        ]}
                        onPress={() => setConfThres(preset)}
                      >
                        <Text
                          style={[
                            styles.presetPillText,
                            { color: textSecondary },
                            Math.abs(confThres - preset) < 0.005 && styles.presetPillTextActive,
                          ]}
                        >
                          {preset.toFixed(2)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <View
                    style={[
                      styles.controlRow,
                      { backgroundColor: surfaceMuted, borderColor: cardBorder },
                    ]}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.controlLabel, { color: textPrimary }]} numberOfLines={1}>
                        IoU / Overlap Filter
                      </Text>
                      <Text style={[styles.controlSub, { color: textSecondary }]} numberOfLines={1}>
                        0.20 – 0.80 (default 0.50)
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

                  <View
                    style={[
                      styles.controlRow,
                      { backgroundColor: surfaceMuted, borderColor: cardBorder },
                    ]}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.controlLabel, { color: textPrimary }]} numberOfLines={1}>
                        Max Detections
                      </Text>
                      <Text style={[styles.controlSub, { color: textSecondary }]} numberOfLines={1}>
                        10 – 300 per image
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

                <Text style={[styles.filterHeading, { color: textPrimary }]}>
                  Damage Class Filter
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
                      >
                        <View style={[styles.classColorDot, { backgroundColor: cls.color }]} />
                        <Text
                          style={[styles.classChipText, { color: textPrimary }]}
                          numberOfLines={1}
                          ellipsizeMode="tail"
                        >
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
              </View>
            ) : null}

            {batchProgress.running ? (
              <View style={[styles.progressCard, { backgroundColor: surfaceMuted }]}>
                <View style={styles.progressTop}>
                  <ActivityIndicator size="small" color={theme.colors.primary} />
                  <Text style={[styles.progressText, { color: textPrimary }]} numberOfLines={1}>
                    Analyzing {batchProgress.current} of {batchProgress.total}:{' '}
                    {batchProgress.currentName}
                  </Text>
                </View>
                <View style={[styles.progressTrack, { backgroundColor: cardBorder }]}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.round(
                          (batchProgress.current / Math.max(1, batchProgress.total)) * 100
                        )}%`,
                      },
                    ]}
                  />
                </View>
              </View>
            ) : null}

            {batchError ? <Text style={styles.errorText}>{batchError}</Text> : null}

            {activeSection.items.length > 0 ? (
              <View style={styles.batchActionRow}>
                {activeSummary && activeSummary.pendingCount > 0 ? (
                  <TouchableOpacity
                    style={[styles.runBtn, { flex: 1 }, batchProgress.running && { opacity: 0.7 }]}
                    onPress={() =>
                      runBatchOnItems(activeSection.items.filter((i) => !i.result))
                    }
                    disabled={batchProgress.running}
                  >
                    <MaterialIcons name="analytics" size={20} color="#ffffff" />
                    <Text style={styles.runBtnText} numberOfLines={1}>
                      Analyze {activeSummary.pendingCount} Pending
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    style={[styles.runBtn, { flex: 1 }, batchProgress.running && { opacity: 0.7 }]}
                    onPress={() => runBatchOnItems(activeSection.items)}
                    disabled={batchProgress.running}
                  >
                    <MaterialIcons name="refresh" size={20} color="#ffffff" />
                    <Text style={styles.runBtnText} numberOfLines={1}>
                      Re-analyze All ({activeSection.items.length})
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : null}
          </View>

          {/* Section-Wise Output Results */}
          <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.cardHeader}>
              <View style={styles.cardHeaderLeft}>
                <MaterialIcons name="view-agenda" size={20} color={theme.colors.primary} />
                <Text style={[styles.cardTitle, { color: textPrimary }]} numberOfLines={1}>
                  Section Outputs ({filteredSectionItems.length})
                </Text>
              </View>
            </View>

            {activeSection.items.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterPillsRow}
              >
                {(
                  [
                    { key: 'all', label: `All (${activeSection.items.length})` },
                    {
                      key: 'potholes',
                      label: `Potholes (${
                        activeSection.items.filter((i) =>
                          i.result?.detections.some((d) => d.damage_code === 'D40')
                        ).length
                      })`,
                    },
                    {
                      key: 'high',
                      label: `High Sev (${
                        activeSection.items.filter((i) =>
                          i.result?.detections.some((d) => d.severity === 'High')
                        ).length
                      })`,
                    },
                    {
                      key: 'clean',
                      label: `Clean (${
                        activeSection.items.filter(
                          (i) => i.result && i.result.detections.length === 0
                        ).length
                      })`,
                    },
                    {
                      key: 'pending',
                      label: `Pending (${
                        activeSection.items.filter((i) => !i.result).length
                      })`,
                    },
                  ] as { key: SectionItemFilter; label: string }[]
                ).map((f) => (
                  <TouchableOpacity
                    key={f.key}
                    style={[
                      styles.filterPill,
                      { backgroundColor: surfaceMuted },
                      sectionFilter === f.key && styles.filterPillActive,
                    ]}
                    onPress={() => setSectionFilter(f.key)}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        { color: textSecondary },
                        sectionFilter === f.key && styles.filterPillTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {f.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : null}

            {filteredSectionItems.length === 0 ? (
              <View style={[styles.emptySectionBox, { backgroundColor: surfaceMuted }]}>
                <MaterialIcons name="photo-library" size={30} color={textSecondary} />
                <Text style={[styles.emptySectionTitle, { color: textPrimary }]}>
                  {activeSection.items.length === 0
                    ? 'No Images Added Yet'
                    : 'No Images Match Filter'}
                </Text>
                <Text style={[styles.emptySectionSub, { color: textSecondary }]}>
                  {activeSection.items.length === 0
                    ? 'Tap Gallery above to select 10–11 road photos for this section.'
                    : 'Switch to the All filter tab to see all images.'}
                </Text>
              </View>
            ) : (
              <View style={styles.sectionItemsList}>
                {filteredSectionItems.map((item, idx) => {
                  const isExpanded = expandedItemId === item.id;
                  const dets = item.result?.detections || [];
                  const potholes = dets.filter((d) => d.damage_code === 'D40').length;
                  const hasHigh = dets.some((d) => d.severity === 'High');
                  const hasMedium = dets.some((d) => d.severity === 'Medium');

                  const imgW = item.result?.image_size?.width || item.naturalSize?.width || 640;
                  const imgH = item.result?.image_size?.height || item.naturalSize?.height || 480;
                  const aspect = Math.min(2.2, Math.max(0.65, imgW / imgH));
                  const computedHeight = previewWidth > 0 ? previewWidth / aspect : 220;
                  const boxScale =
                    previewWidth > 0 ? Math.min(previewWidth / imgW, computedHeight / imgH) : 1;
                  const offsetX = previewWidth > 0 ? (previewWidth - imgW * boxScale) / 2 : 0;
                  const offsetY = previewWidth > 0 ? (computedHeight - imgH * boxScale) / 2 : 0;

                  const showAnnotatedImage = Boolean(item.result) || isExpanded;

                  return (
                    <View
                      key={item.id}
                      style={[
                        styles.imageResultCard,
                        { backgroundColor: surfaceMuted, borderColor: cardBorder },
                      ]}
                    >
                      <TouchableOpacity
                        style={styles.imageResultHeader}
                        onPress={() => setExpandedItemId(isExpanded ? null : item.id)}
                        activeOpacity={0.8}
                      >
                        <Image source={{ uri: item.uri }} style={styles.itemThumb} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            style={[styles.itemTitle, { color: textPrimary }]}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                          >
                            #{idx + 1} • {item.filename}
                          </Text>
                          {item.result ? (
                            <View style={styles.itemBadgesRow}>
                              {potholes > 0 ? (
                                <View style={[styles.tagPill, { backgroundColor: '#FFBE0028' }]}>
                                  <Text style={[styles.tagPillText, { color: '#b45309' }]}>
                                    POTHOLE ({potholes})
                                  </Text>
                                </View>
                              ) : null}
                              {hasHigh ? (
                                <View style={[styles.tagPill, { backgroundColor: '#dc262622' }]}>
                                  <Text style={[styles.tagPillText, { color: '#dc2626' }]}>
                                    HIGH SEV
                                  </Text>
                                </View>
                              ) : null}
                              {dets.length === 0 ? (
                                <View style={[styles.tagPill, { backgroundColor: '#16a34a20' }]}>
                                  <Text style={[styles.tagPillText, { color: '#16a34a' }]}>
                                    CLEAN
                                  </Text>
                                </View>
                              ) : potholes === 0 ? (
                                <View style={[styles.tagPill, { backgroundColor: '#ef444420' }]}>
                                  <Text style={[styles.tagPillText, { color: '#dc2626' }]}>
                                    {hasMedium ? 'CRACK • MED' : 'CRACK • LOW'}
                                  </Text>
                                </View>
                              ) : null}
                              {item.result.inference_ms ? (
                                <Text style={[styles.itemLatency, { color: textSecondary }]} numberOfLines={1}>
                                  {item.result.inference_ms}ms
                                </Text>
                              ) : null}
                            </View>
                          ) : item.error ? (
                            <Text
                              style={[styles.itemStatusText, { color: theme.colors.error }]}
                              numberOfLines={1}
                            >
                              {item.error}
                            </Text>
                          ) : (
                            <Text style={[styles.itemStatusText, { color: textSecondary }]} numberOfLines={1}>
                              Pending analysis
                            </Text>
                          )}
                        </View>
                        <TouchableOpacity
                          style={styles.itemRemoveBtn}
                          onPress={() => handleRemoveImageFromSection(item.id)}
                        >
                          <MaterialIcons name="close" size={17} color={textSecondary} />
                        </TouchableOpacity>
                        <MaterialIcons
                          name={isExpanded ? 'expand-less' : 'expand-more'}
                          size={22}
                          color={textSecondary}
                        />
                      </TouchableOpacity>

                      {showAnnotatedImage ? (
                        <View style={[styles.expandedBody, { borderTopColor: cardBorder }]}>
                          <View
                            onLayout={handlePreviewLayout}
                            style={[
                              styles.previewFrame,
                              {
                                backgroundColor: cardBg,
                                borderColor: cardBorder,
                                height: computedHeight,
                              },
                            ]}
                          >
                            <Image
                              source={{ uri: item.uri }}
                              style={styles.previewImage}
                              resizeMode="contain"
                            />
                            {item.result && previewWidth > 0
                              ? dets.map((det, dIdx) => {
                                  const [x1, y1, x2, y2] = det.bbox_xyxy;
                                  const left = Math.max(0, offsetX + x1 * boxScale);
                                  const top = Math.max(0, offsetY + y1 * boxScale);
                                  const width = Math.max(14, (x2 - x1) * boxScale);
                                  const height = Math.max(14, (y2 - y1) * boxScale);
                                  const color =
                                    DAMAGE_CLASS_MAP[det.damage_code]?.color || '#FF5050';
                                  const shortType =
                                    det.damage_code === 'D40'
                                      ? 'Pothole'
                                      : det.damage_code === 'D20'
                                      ? 'Alligator'
                                      : det.damage_code === 'D10'
                                      ? 'Transverse'
                                      : 'Crack';
                                  return (
                                    <View
                                      key={`${det.damage_code}-${dIdx}`}
                                      style={[
                                        styles.bboxOverlay,
                                        { left, top, width, height, borderColor: color },
                                      ]}
                                    >
                                      <View style={[styles.bboxTag, { backgroundColor: color }]}>
                                        <Text style={styles.bboxTagText} numberOfLines={1}>
                                          {shortType} {Math.round(det.confidence * 100)}%
                                          {det.severity === 'High' ? ' • HIGH' : ''}
                                        </Text>
                                      </View>
                                    </View>
                                  );
                                })
                              : null}

                            {item.result && dets.length === 0 ? (
                              <View style={styles.cleanOverlayBadge}>
                                <MaterialIcons name="check-circle" size={14} color="#ffffff" />
                                <Text style={styles.cleanOverlayText}>CLEAN ROAD</Text>
                              </View>
                            ) : null}
                          </View>

                          {item.result &&
                          dets.length === 0 &&
                          item.result.peak_signal &&
                          item.result.peak_signal.confidence >= 0.05 ? (
                            <View style={[styles.subThresholdBanner, { backgroundColor: '#f59e0b18', borderColor: '#f59e0b50' }]}>
                              <MaterialIcons name="info-outline" size={15} color="#b45309" />
                              <Text style={[styles.subThresholdText, { color: isDark ? '#fbbf24' : '#92400e' }]}>
                                Sub-threshold signal: {item.result.peak_signal.damage_code} (
                                {(item.result.peak_signal.confidence * 100).toFixed(1)}%) — lower Confidence in Config to detect faint damage.
                              </Text>
                            </View>
                          ) : null}

                          {isExpanded && dets.length > 0 ? (
                            <View style={styles.detectionList}>
                              {dets.map((det, dIdx) => {
                                const spec = DAMAGE_CLASS_MAP[det.damage_code];
                                const sevColor =
                                  det.severity === 'High'
                                    ? '#dc2626'
                                    : det.severity === 'Medium'
                                    ? '#d97706'
                                    : '#16a34a';
                                return (
                                  <View
                                    key={`${det.damage_code}-det-${dIdx}`}
                                    style={[
                                      styles.detectionItem,
                                      { backgroundColor: cardBg, borderColor: cardBorder },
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
                                        <Text
                                          style={[styles.detectionTitle, { color: textPrimary }]}
                                          numberOfLines={1}
                                        >
                                          {det.damage_type}
                                        </Text>
                                      </View>
                                      <View
                                        style={[
                                          styles.severityBadge,
                                          { backgroundColor: sevColor + '20' },
                                        ]}
                                      >
                                        <Text style={[styles.severityText, { color: sevColor }]}>
                                          {det.severity.toUpperCase()}
                                        </Text>
                                      </View>
                                    </View>
                                    <View style={styles.detectionMetaRow}>
                                      <Text style={[styles.detectionMeta, { color: textSecondary }]}>
                                        Conf: {(det.confidence * 100).toFixed(1)}%
                                      </Text>
                                      <Text style={[styles.detectionMeta, { color: textSecondary }]}>
                                        Box: [{det.bbox_xyxy.map((n) => Math.round(n)).join(', ')}]
                                      </Text>
                                    </View>
                                    {det.gps_lat !== null && det.gps_lon !== null ? (
                                      <Text
                                        style={[styles.detectionGps, { color: theme.colors.primary }]}
                                      >
                                        EXIF GPS: {det.gps_lat}, {det.gps_lon}
                                      </Text>
                                    ) : null}
                                  </View>
                                );
                              })}
                            </View>
                          ) : !item.result ? (
                            <TouchableOpacity
                              style={[
                                styles.singleRunBtn,
                                { backgroundColor: cardBg, borderColor: cardBorder },
                              ]}
                              onPress={() => runBatchOnItems([item])}
                              disabled={batchProgress.running}
                            >
                              <MaterialIcons
                                name="play-arrow"
                                size={18}
                                color={theme.colors.primary}
                              />
                              <Text style={styles.singleRunText}>Analyze This Image</Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* Written Section-Wise Analysis Summary Below Section Outputs */}
          {writtenSummary ? (
            <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
              <View style={styles.cardHeader}>
                <View style={styles.cardHeaderLeft}>
                  <MaterialIcons name="description" size={20} color={theme.colors.primary} />
                  <Text style={[styles.cardTitle, { color: textPrimary }]} numberOfLines={1}>
                    Written Section Summary
                  </Text>
                </View>
                <View
                  style={[
                    styles.conditionBadge,
                    {
                      backgroundColor:
                        writtenSummary.conditionTone === 'critical'
                          ? '#dc262620'
                          : writtenSummary.conditionTone === 'moderate'
                          ? '#d9770620'
                          : writtenSummary.conditionTone === 'minor'
                          ? '#2563eb20'
                          : '#16a34a20',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.conditionBadgeText,
                      {
                        color:
                          writtenSummary.conditionTone === 'critical'
                            ? '#dc2626'
                            : writtenSummary.conditionTone === 'moderate'
                            ? '#d97706'
                            : writtenSummary.conditionTone === 'minor'
                            ? '#2563eb'
                            : '#16a34a',
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {writtenSummary.conditionLabel}
                  </Text>
                </View>
              </View>

              <Text style={[styles.writtenOverview, { color: textPrimary }]}>
                {writtenSummary.overviewText}
              </Text>

              <View style={[styles.findingsBox, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}>
                {writtenSummary.findings.map((line, fIdx) => (
                  <View key={fIdx} style={styles.findingRow}>
                    <View style={styles.findingBullet} />
                    <Text style={[styles.findingText, { color: textPrimary }]}>{line}</Text>
                  </View>
                ))}
              </View>

              <View style={[styles.recommendBox, { backgroundColor: theme.colors.primary + '12', borderColor: theme.colors.primary + '35' }]}>
                <MaterialIcons name="engineering" size={18} color={theme.colors.primary} />
                <Text style={[styles.recommendText, { color: textPrimary }]}>
                  <Text style={{ fontWeight: '700' }}>Recommended Action: </Text>
                  {writtenSummary.recommendation}
                </Text>
              </View>

              <TouchableOpacity
                style={[styles.shareSummaryBtn, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}
                onPress={() => {
                  Share.share({
                    title: `${activeSection.name} Summary`,
                    message: writtenSummary.shareText,
                  }).catch(() => {});
                }}
                activeOpacity={0.85}
              >
                <MaterialIcons name="share" size={18} color={theme.colors.primary} />
                <Text style={[styles.shareSummaryText, { color: theme.colors.primary }]}>
                  Share Written Section Report
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={{ height: 96 }} />
        </ScrollView>
      )}

      {/* Rename Section Modal */}
      <Modal
        visible={renameTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setRenameTarget(null)}
      >
        <View style={styles.modalCenterOverlay}>
          <View style={[styles.renameModalCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <Text style={[styles.modalTitle, { color: textPrimary }]}>Rename Section</Text>
            <TextInput
              style={[
                styles.sectionNameInput,
                {
                  backgroundColor: surfaceMuted,
                  borderColor: cardBorder,
                  color: textPrimary,
                  marginTop: 12,
                },
              ]}
              value={renameDraft}
              onChangeText={setRenameDraft}
              placeholder="Enter section name"
              placeholderTextColor={isDark ? '#71717a' : '#9ca3af'}
              autoFocus
            />
            <View style={styles.renameActions}>
              <TouchableOpacity
                style={[styles.renameCancelBtn, { backgroundColor: surfaceMuted }]}
                onPress={() => setRenameTarget(null)}
              >
                <Text style={[styles.renameCancelText, { color: textPrimary }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.renameSaveBtn} onPress={handleSaveRename}>
                <Text style={styles.renameSaveText}>Save Name</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Optional Advanced Engine Endpoint Modal (hidden from main flow) */}
      <Modal
        visible={endpointModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setEndpointModalVisible(false)}
      >
        <View style={styles.modalCenterOverlay}>
          <View style={[styles.renameModalCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <Text style={[styles.modalTitle, { color: textPrimary }]}>Model Engine Endpoint</Text>
            <Text style={[styles.sectionHelpText, { color: textSecondary, marginTop: 6 }]}>
              CivicRoad automatically connects to your local ONNX runner. Override only if hosted remotely.
            </Text>
            <TextInput
              style={[
                styles.sectionNameInput,
                {
                  backgroundColor: surfaceMuted,
                  borderColor: cardBorder,
                  color: textPrimary,
                  marginTop: 12,
                },
              ]}
              value={endpointDraft}
              onChangeText={setEndpointDraft}
              placeholder="http://192.168.1.12:8000"
              placeholderTextColor={isDark ? '#71717a' : '#9ca3af'}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={styles.renameActions}>
              <TouchableOpacity
                style={[styles.renameCancelBtn, { backgroundColor: surfaceMuted }]}
                onPress={() => setEndpointModalVisible(false)}
              >
                <Text style={[styles.renameCancelText, { color: textPrimary }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.renameSaveBtn} onPress={handleSaveCustomEndpoint}>
                <Text style={styles.renameSaveText}>Connect</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Multi-Select Reported Road Photos Modal */}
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
                Select Reported Photos ({selectedReportIds.length})
              </Text>
              <TouchableOpacity onPress={() => setReportPickerVisible(false)}>
                <MaterialIcons name="close" size={22} color={textSecondary} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={styles.modalList}>
              {complaints.map((c) => {
                const checked = selectedReportIds.includes(c.id);
                return (
                  <TouchableOpacity
                    key={c.id}
                    style={[
                      styles.reportPickRow,
                      {
                        backgroundColor: checked ? theme.colors.primary + '12' : surfaceMuted,
                        borderColor: checked ? theme.colors.primary : cardBorder,
                      },
                    ]}
                    onPress={() =>
                      setSelectedReportIds((prev) =>
                        prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                      )
                    }
                  >
                    <Image source={{ uri: c.geoTagImage.uri }} style={styles.reportThumb} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        style={[styles.reportPickTitle, { color: textPrimary }]}
                        numberOfLines={1}
                      >
                        {c.title}
                      </Text>
                      <Text
                        style={[styles.reportPickSub, { color: textSecondary }]}
                        numberOfLines={1}
                      >
                        {c.id} • {c.location.street}
                      </Text>
                    </View>
                    <MaterialIcons
                      name={checked ? 'check-box' : 'check-box-outline-blank'}
                      size={22}
                      color={checked ? theme.colors.primary : textSecondary}
                    />
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity style={styles.runBtn} onPress={handleAddSelectedReports}>
              <MaterialIcons name="add-circle" size={20} color="#ffffff" />
              <Text style={styles.runBtnText}>
                Add {selectedReportIds.length} Selected Photo{selectedReportIds.length === 1 ? '' : 's'}
              </Text>
            </TouchableOpacity>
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
  activeSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  exitSectionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    flexShrink: 0,
  },
  exitSectionText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '700',
  },
  activeSectionTitleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  activeSectionTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  modelHeaderBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    flexShrink: 0,
  },
  modelHeaderBadgeText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  enginePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    flexShrink: 0,
  },
  engineDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  enginePillText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '700',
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
    justifyContent: 'space-between',
    rowGap: 10,
  },
  kpiCard: {
    width: '48.5%',
    minWidth: 0,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: 'space-between',
  },
  kpiHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  kpiLabel: {
    flex: 1,
    minWidth: 0,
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
    flexShrink: 0,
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
    flex: 1,
    minWidth: 0,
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
    gap: 8,
  },
  cardHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    flexShrink: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 16,
    fontWeight: '700',
  },
  sectionHelpText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    lineHeight: 17,
  },
  sectionNameInput: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
  },
  sectionsList: {
    gap: 10,
  },
  sectionCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  sectionCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionCardTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 15,
    fontWeight: '700',
  },
  sectionCardMeta: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    marginTop: 2,
  },
  sectionIconActions: {
    flexDirection: 'row',
    gap: 6,
    flexShrink: 0,
  },
  iconMiniBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 6,
  },
  sectionMetricPill: {
    width: '23.5%',
    minWidth: 0,
    alignItems: 'center',
    paddingVertical: 7,
    paddingHorizontal: 4,
    borderRadius: 8,
  },
  sectionMetricVal: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
    fontWeight: '800',
  },
  sectionMetricLbl: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    marginTop: 1,
  },
  enterSectionBtn: {
    height: 40,
    borderRadius: 10,
    backgroundColor: theme.colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  enterSectionText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
    color: '#ffffff',
  },
  emptySectionBox: {
    alignItems: 'center',
    padding: 22,
    borderRadius: 12,
    gap: 6,
  },
  emptySectionTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
    fontWeight: '700',
  },
  emptySectionSub: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    textAlign: 'center',
  },
  summaryGrid2x2: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8,
  },
  summaryBox2x2: {
    width: '48.5%',
    minWidth: 0,
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  summaryVal: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 19,
    fontWeight: '800',
  },
  summaryLbl: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  classSummaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  classSummaryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  classSummaryText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
  },
  settingsToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    flexShrink: 0,
  },
  settingsToggleText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  settingsDrawer: {
    gap: 12,
    marginTop: 4,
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
    gap: 8,
  },
  modelOptionLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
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
    flexShrink: 0,
  },
  modelDescText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
  },
  specBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  specMetricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  specMetricItem: {
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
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
  sourceBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sourceBtn: {
    flex: 1,
    minWidth: 0,
    height: 42,
    paddingHorizontal: 6,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  sourceBtnText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '600',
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
    flexShrink: 0,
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
    justifyContent: 'space-between',
    rowGap: 8,
  },
  classChip: {
    width: '48.5%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  classColorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    flexShrink: 0,
  },
  classChipText: {
    flex: 1,
    minWidth: 0,
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
  },
  progressCard: {
    padding: 12,
    borderRadius: 12,
    gap: 8,
  },
  progressTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  progressText: {
    flex: 1,
    minWidth: 0,
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '600',
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: theme.colors.primary,
  },
  batchActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  errorText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    color: theme.colors.error,
    lineHeight: 17,
  },
  runBtn: {
    height: 46,
    borderRadius: 12,
    backgroundColor: theme.colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  runBtnText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
  },
  latencyText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
    flexShrink: 0,
  },
  filterPillsRow: {
    gap: 6,
  },
  filterPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
  },
  filterPillActive: {
    backgroundColor: theme.colors.primary,
  },
  filterPillText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
  },
  filterPillTextActive: {
    color: '#ffffff',
  },
  sectionItemsList: {
    gap: 10,
  },
  imageResultCard: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  imageResultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
  },
  itemThumb: {
    width: 48,
    height: 48,
    borderRadius: 8,
    flexShrink: 0,
  },
  itemTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
  },
  itemBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 3,
  },
  itemStatusText: {
    flexShrink: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '600',
  },
  itemLatency: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    flexShrink: 0,
  },
  itemRemoveBtn: {
    padding: 4,
    flexShrink: 0,
  },
  expandedBody: {
    borderTopWidth: 1,
    padding: 10,
    gap: 10,
  },
  previewFrame: {
    width: '100%',
    borderRadius: 10,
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
  detectionList: {
    gap: 8,
  },
  detectionItem: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    gap: 6,
  },
  detectionTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  detectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  detectionTitle: {
    flex: 1,
    minWidth: 0,
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
  },
  severityBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    flexShrink: 0,
  },
  severityText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '800',
  },
  detectionMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 6,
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
  singleRunBtn: {
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  singleRunText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  modalCenterOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  renameModalCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
  },
  renameActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  renameCancelBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameCancelText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '600',
  },
  renameSaveBtn: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameSaveText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
    color: '#ffffff',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    maxHeight: '75%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 16,
    fontWeight: '700',
  },
  modalList: {
    gap: 8,
    paddingBottom: 12,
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
    flexShrink: 0,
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
  tagPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  tagPillText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '800',
  },
  cleanOverlayBadge: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    backgroundColor: '#16a34a',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  cleanOverlayText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '800',
    color: '#ffffff',
  },
  conditionBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    flexShrink: 0,
  },
  conditionBadgeText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '700',
  },
  writtenOverview: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    lineHeight: 19,
  },
  findingsBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  findingRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  findingBullet: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: theme.colors.primary,
    marginTop: 6,
  },
  findingText: {
    flex: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    lineHeight: 18,
  },
  recommendBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  recommendText: {
    flex: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    lineHeight: 18,
  },
  shareSummaryBtn: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  shareSummaryText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
  },
  presetRow: {
    flexDirection: 'row',
    gap: 6,
  },
  presetPill: {
    flex: 1,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetPillActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  presetPillText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '700',
  },
  presetPillTextActive: {
    color: '#ffffff',
  },
  subThresholdBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  subThresholdText: {
    flex: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
  },
});
