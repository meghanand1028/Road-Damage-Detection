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
  AnalysisSection,
  analyzeRoadImage,
  checkServerHealth,
  DAMAGE_CLASS_MAP,
  DAMAGE_CLASSES,
  DamageCode,
  getNextDefaultSectionName,
  getSavedServerUrl,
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
  const [showSettings, setShowSettings] = useState(false);

  // Inference server connection
  const [serverUrl, setServerUrl] = useState<string>('');
  const [serverStatus, setServerStatus] = useState<{
    checked: boolean;
    online: boolean;
    message: string;
  }>({ checked: false, online: false, message: 'Not connected' });
  const [isCheckingServer, setIsCheckingServer] = useState(false);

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

  useEffect(() => {
    const unsub = complaintsStore.subscribe(() => {
      setComplaints([...complaintsStore.getComplaints()]);
    });
    getSavedServerUrl().then((url) => setServerUrl(url));
    loadAnalysisSections().then((loaded) => setSections(loaded));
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

  const activeModelSpec =
    RDD_MODELS.find((m) => m.key === selectedModel) || RDD_MODELS[0];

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
        quality: 0.9,
        exif: true,
      });
      if (!res.canceled && res.assets && res.assets.length > 0) {
        const mapped: SectionImageItem[] = res.assets.map((asset, idx) => ({
          id: createId(`img-${idx}`),
          uri: asset.uri,
          filename: asset.fileName || asset.uri.split('/').pop() || `Road_Image_${idx + 1}.jpg`,
          naturalSize:
            asset.width && asset.height ? { width: asset.width, height: asset.height } : undefined,
        }));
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
        quality: 0.9,
        exif: true,
      });
      if (!res.canceled && res.assets && res.assets.length > 0) {
        const asset = res.assets[0];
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
      filename: `${c.id} (${c.category})`,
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

  const handleTestServer = async () => {
    if (isCheckingServer) return;
    setIsCheckingServer(true);
    const saved = await saveServerUrl(serverUrl);
    setServerUrl(saved);
    const status = await checkServerHealth(saved);
    setServerStatus({ checked: true, online: status.online, message: status.message });
    setIsCheckingServer(false);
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

    const savedUrl = await saveServerUrl(serverUrl);
    setServerUrl(savedUrl);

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
          serverUrl: savedUrl,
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
        const msg = err?.message || 'Inference failed';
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
      setServerStatus({
        checked: true,
        online: true,
        message: `Connected (${activeModelSpec.name})`,
      });
    } else if (firstError) {
      setBatchError(firstError);
      setServerStatus((prev) => ({ ...prev, checked: true, online: false }));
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

  const renderServerAndModelControls = (compact = false) => (
    <>
      {/* Model Selector */}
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
                    {model.onnxSizeMb} MB
                  </Text>
                </View>
                {!compact ? (
                  <Text style={[styles.modelDescText, { color: textSecondary }]}>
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
            </View>
          </View>
        ) : null}
      </View>

      {/* Inference Server Connection */}
      <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
        <View style={styles.cardHeader}>
          <View style={styles.cardHeaderLeft}>
            <MaterialIcons name="dns" size={20} color={theme.colors.primary} />
            <Text style={[styles.cardTitle, { color: textPrimary }]}>ONNX Inference Server</Text>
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
              {serverStatus.online ? 'CONNECTED' : serverStatus.checked ? 'OFFLINE' : 'READY'}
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
            : 'Run: python "model info and model in binary formate/inference_server.py"'}
        </Text>
      </View>
    </>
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
          /* Inside Section Header with Exit Section action */
          <View style={styles.activeSectionHeader}>
            <TouchableOpacity
              style={[styles.exitSectionBtn, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}
              onPress={handleExitSection}
              activeOpacity={0.85}
            >
              <MaterialIcons name="arrow-back" size={18} color={textPrimary} />
              <Text style={[styles.exitSectionText, { color: textPrimary }]}>Exit Section</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.activeSectionTitleWrap}
              onPress={() => {
                setRenameTarget({ id: activeSection.id, name: activeSection.name });
                setRenameDraft(activeSection.name);
              }}
            >
              <Text style={[styles.activeSectionTitle, { color: textPrimary }]} numberOfLines={1}>
                {activeSection.name}
              </Text>
              <MaterialIcons name="edit" size={15} color={theme.colors.primary} />
            </TouchableOpacity>

            <View style={[styles.modelHeaderBadge, { backgroundColor: theme.colors.primary + '15' }]}>
              <Text style={styles.modelHeaderBadgeText}>{activeSection.items.length} imgs</Text>
            </View>
          </View>
        ) : (
          /* Hub Header */
          <>
            <View style={styles.headerTop}>
              <View>
                <Text style={[styles.headerTitle, { color: textPrimary }]}>
                  Civic Road Analytics
                </Text>
                <Text style={[styles.headerSubtitle, { color: textSecondary }]}>
                  Live Metrics & Section-Wise Model Analysis
                </Text>
              </View>
              <View
                style={[styles.modelHeaderBadge, { backgroundColor: theme.colors.primary + '15' }]}
              >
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
          </>
        )}
      </View>

      {!activeSection ? (
        /* ════════════════════════════════════════════════════════════════════
           SECTIONS HUB (Create Section, Enter Section, KPIs, Model & Server)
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

          {/* Create New Analysis Section */}
          <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.cardHeader}>
              <View style={styles.cardHeaderLeft}>
                <MaterialIcons name="create-new-folder" size={20} color={theme.colors.primary} />
                <Text style={[styles.cardTitle, { color: textPrimary }]}>
                  New Road Analysis Section
                </Text>
              </View>
            </View>
            <Text style={[styles.sectionHelpText, { color: textSecondary }]}>
              Group 10–11+ road images together in one section so pothole & crack outputs stay organized. Leave blank to use default naming ({defaultSectionPlaceholder}).
            </Text>

            <TextInput
              style={[
                styles.sectionNameInput,
                { backgroundColor: surfaceMuted, borderColor: cardBorder, color: textPrimary },
              ]}
              placeholder={`Section name (default: ${defaultSectionPlaceholder})`}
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
                <Text style={[styles.cardTitle, { color: textPrimary }]}>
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
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.sectionCardTitle, { color: textPrimary }]}>
                            {section.name}
                          </Text>
                          <Text style={[styles.sectionCardMeta, { color: textSecondary }]}>
                            {modelName} • {new Date(section.updatedAt).toLocaleDateString()}
                          </Text>
                        </View>
                        <View style={styles.sectionIconActions}>
                          <TouchableOpacity
                            style={[styles.iconMiniBtn, { backgroundColor: cardBg, borderColor: cardBorder }]}
                            onPress={() => {
                              setRenameTarget({ id: section.id, name: section.name });
                              setRenameDraft(section.name);
                            }}
                          >
                            <MaterialIcons name="edit" size={16} color={textSecondary} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.iconMiniBtn, { backgroundColor: cardBg, borderColor: cardBorder }]}
                            onPress={() => handleDeleteSection(section)}
                          >
                            <MaterialIcons name="delete-outline" size={16} color={theme.colors.error} />
                          </TouchableOpacity>
                        </View>
                      </View>

                      <View style={styles.sectionMetricsStrip}>
                        <View style={styles.sectionMetricPill}>
                          <Text style={[styles.sectionMetricVal, { color: textPrimary }]}>
                            {summary.imageCount}
                          </Text>
                          <Text style={[styles.sectionMetricLbl, { color: textSecondary }]}>
                            Images
                          </Text>
                        </View>
                        <View style={styles.sectionMetricPill}>
                          <Text style={[styles.sectionMetricVal, { color: '#d97706' }]}>
                            {summary.potholeCount}
                          </Text>
                          <Text style={[styles.sectionMetricLbl, { color: textSecondary }]}>
                            Potholes
                          </Text>
                        </View>
                        <View style={styles.sectionMetricPill}>
                          <Text style={[styles.sectionMetricVal, { color: theme.colors.primary }]}>
                            {summary.totalDefects}
                          </Text>
                          <Text style={[styles.sectionMetricLbl, { color: textSecondary }]}>
                            Defects
                          </Text>
                        </View>
                        <View style={styles.sectionMetricPill}>
                          <Text style={[styles.sectionMetricVal, { color: theme.colors.error }]}>
                            {summary.highCount}
                          </Text>
                          <Text style={[styles.sectionMetricLbl, { color: textSecondary }]}>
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

          {renderServerAndModelControls(false)}

          <View style={{ height: 96 }} />
        </ScrollView>
      ) : (
        /* ════════════════════════════════════════════════════════════════════
           INSIDE ACTIVE SECTION (Batch 10-11 Images & Section-Wise Pothole Output)
           ════════════════════════════════════════════════════════════════════ */
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Section Summary Card */}
          {activeSummary ? (
            <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
              <View style={styles.cardHeader}>
                <View style={styles.cardHeaderLeft}>
                  <MaterialIcons name="summarize" size={20} color={theme.colors.primary} />
                  <Text style={[styles.cardTitle, { color: textPrimary }]}>
                    Section Output Summary
                  </Text>
                </View>
                <Text style={[styles.latencyText, { color: textSecondary }]}>
                  {activeSummary.analyzedCount}/{activeSummary.imageCount} analyzed
                </Text>
              </View>

              <View style={styles.summaryGrid4}>
                <View style={[styles.summaryBox, { backgroundColor: surfaceMuted }]}>
                  <Text style={[styles.summaryVal, { color: textPrimary }]}>
                    {activeSummary.imageCount}
                  </Text>
                  <Text style={[styles.summaryLbl, { color: textSecondary }]}>Images</Text>
                </View>
                <View style={[styles.summaryBox, { backgroundColor: '#FFBE0020' }]}>
                  <Text style={[styles.summaryVal, { color: '#d97706' }]}>
                    {activeSummary.potholeCount}
                  </Text>
                  <Text style={[styles.summaryLbl, { color: '#b45309' }]}>Potholes (D40)</Text>
                </View>
                <View style={[styles.summaryBox, { backgroundColor: surfaceMuted }]}>
                  <Text style={[styles.summaryVal, { color: theme.colors.primary }]}>
                    {activeSummary.totalDefects}
                  </Text>
                  <Text style={[styles.summaryLbl, { color: textSecondary }]}>All Defects</Text>
                </View>
                <View style={[styles.summaryBox, { backgroundColor: '#dc262615' }]}>
                  <Text style={[styles.summaryVal, { color: '#dc2626' }]}>
                    {activeSummary.highCount}
                  </Text>
                  <Text style={[styles.summaryLbl, { color: '#dc2626' }]}>High Sev</Text>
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
                    <Text style={[styles.classSummaryText, { color: textPrimary }]}>
                      {cls.code}: {activeSummary.classCounts[cls.code]}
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
                <Text style={[styles.cardTitle, { color: textPrimary }]}>
                  Add Road Images to Section
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.settingsToggleBtn, { backgroundColor: surfaceMuted }]}
                onPress={() => setShowSettings((s) => !s)}
              >
                <MaterialIcons name="tune" size={15} color={theme.colors.primary} />
                <Text style={styles.settingsToggleText}>
                  {showSettings ? 'Hide Config' : 'Model Config'}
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
                <Text style={[styles.sourceBtnText, { color: textPrimary }]}>Gallery (Multi)</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.sourceBtn, { backgroundColor: surfaceMuted, borderColor: cardBorder }]}
                onPress={handleCaptureCamera}
                disabled={batchProgress.running}
              >
                <MaterialIcons name="photo-camera" size={18} color={theme.colors.primary} />
                <Text style={[styles.sourceBtnText, { color: textPrimary }]}>Camera</Text>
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
                <Text style={[styles.sourceBtnText, { color: textPrimary }]}>Reports</Text>
              </TouchableOpacity>
            </View>

            {showSettings ? (
              <View style={styles.settingsDrawer}>
                {renderServerAndModelControls(true)}

                <View style={styles.controlsGrid}>
                  <View
                    style={[
                      styles.controlRow,
                      { backgroundColor: surfaceMuted, borderColor: cardBorder },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.controlLabel, { color: textPrimary }]}>
                        Confidence Threshold
                      </Text>
                      <Text style={[styles.controlSub, { color: textSecondary }]}>
                        0.10 – 0.90 (default 0.25)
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

                  <View
                    style={[
                      styles.controlRow,
                      { backgroundColor: surfaceMuted, borderColor: cardBorder },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.controlLabel, { color: textPrimary }]}>
                        Overlap / IoU Threshold
                      </Text>
                      <Text style={[styles.controlSub, { color: textSecondary }]}>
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
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.controlLabel, { color: textPrimary }]}>
                        Max Detections / Image
                      </Text>
                      <Text style={[styles.controlSub, { color: textSecondary }]}>
                        10 – 300 (default 100)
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
                    <Text style={styles.runBtnText}>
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
                    <Text style={styles.runBtnText}>
                      Re-analyze All ({activeSection.items.length})
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : null}
          </View>

          {/* Section-Wise Output Results (All Images in This Section) */}
          <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <View style={styles.cardHeader}>
              <View style={styles.cardHeaderLeft}>
                <MaterialIcons name="view-agenda" size={20} color={theme.colors.primary} />
                <Text style={[styles.cardTitle, { color: textPrimary }]}>
                  Section Image Outputs ({filteredSectionItems.length})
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
                    ? 'Use Gallery (Multi) above to add 10–11 road photos into this section.'
                    : 'Try switching to the All filter tab.'}
                </Text>
              </View>
            ) : (
              <View style={styles.sectionItemsList}>
                {filteredSectionItems.map((item, idx) => {
                  const isExpanded = expandedItemId === item.id;
                  const dets = item.result?.detections || [];
                  const potholes = dets.filter((d) => d.damage_code === 'D40').length;
                  const hasHigh = dets.some((d) => d.severity === 'High');

                  const aspect =
                    item.naturalSize && item.naturalSize.width && item.naturalSize.height
                      ? Math.min(2.2, Math.max(0.65, item.naturalSize.width / item.naturalSize.height))
                      : 4 / 3;
                  const computedHeight = previewWidth > 0 ? previewWidth / aspect : 220;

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
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.itemTitle, { color: textPrimary }]} numberOfLines={1}>
                            #{idx + 1} • {item.filename}
                          </Text>
                          {item.result ? (
                            <View style={styles.itemBadgesRow}>
                              <Text
                                style={[
                                  styles.itemStatusText,
                                  {
                                    color:
                                      dets.length > 0
                                        ? hasHigh
                                          ? '#dc2626'
                                          : '#d97706'
                                        : '#16a34a',
                                  },
                                ]}
                              >
                                {dets.length === 0
                                  ? 'Clean (0 defects)'
                                  : `${potholes} Pothole${potholes === 1 ? '' : 's'} • ${dets.length} Defect${dets.length === 1 ? '' : 's'}`}
                              </Text>
                              {item.result.inference_ms ? (
                                <Text style={[styles.itemLatency, { color: textSecondary }]}>
                                  • {item.result.inference_ms}ms
                                </Text>
                              ) : null}
                            </View>
                          ) : item.error ? (
                            <Text style={[styles.itemStatusText, { color: theme.colors.error }]} numberOfLines={1}>
                              Error: {item.error}
                            </Text>
                          ) : (
                            <Text style={[styles.itemStatusText, { color: textSecondary }]}>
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

                      {isExpanded ? (
                        <View style={[styles.expandedBody, { borderTopColor: cardBorder }]}>
                          {/* Annotated Image Preview */}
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
                            {item.result &&
                              previewWidth > 0 &&
                              item.naturalSize &&
                              dets.map((det, dIdx) => {
                                const scaleX = previewWidth / item.naturalSize!.width;
                                const scaleY = computedHeight / item.naturalSize!.height;
                                const [x1, y1, x2, y2] = det.bbox_xyxy;
                                const left = Math.max(0, x1 * scaleX);
                                const top = Math.max(0, y1 * scaleY);
                                const width = Math.max(12, (x2 - x1) * scaleX);
                                const height = Math.max(12, (y2 - y1) * scaleY);
                                const color =
                                  DAMAGE_CLASS_MAP[det.damage_code]?.color || '#FF5050';
                                return (
                                  <View
                                    key={`${det.damage_code}-${dIdx}`}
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
                          </View>

                          {/* Per-Image Detections */}
                          {dets.length > 0 ? (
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
                                        Confidence: {(det.confidence * 100).toFixed(1)}%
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
                          ) : (
                            <TouchableOpacity
                              style={[
                                styles.singleRunBtn,
                                { backgroundColor: cardBg, borderColor: cardBorder },
                              ]}
                              onPress={() => runBatchOnItems([item])}
                              disabled={batchProgress.running}
                            >
                              <MaterialIcons name="play-arrow" size={18} color={theme.colors.primary} />
                              <Text style={styles.singleRunText}>
                                {item.result ? 'Re-run Model on Image' : 'Analyze This Image'}
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}
          </View>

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
                { backgroundColor: surfaceMuted, borderColor: cardBorder, color: textPrimary, marginTop: 12 },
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
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.reportPickTitle, { color: textPrimary }]} numberOfLines={1}>
                        {c.title}
                      </Text>
                      <Text style={[styles.reportPickSub, { color: textSecondary }]} numberOfLines={1}>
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
    gap: 10,
  },
  exitSectionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  exitSectionText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '700',
  },
  activeSectionTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  activeSectionTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 16,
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
  },
  iconMiniBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionMetricsStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  sectionMetricPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(128,128,128,0.08)',
  },
  sectionMetricVal: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
    fontWeight: '800',
  },
  sectionMetricLbl: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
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
  summaryGrid4: {
    flexDirection: 'row',
    gap: 8,
  },
  summaryBox: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 10,
  },
  summaryVal: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 17,
    fontWeight: '800',
  },
  summaryLbl: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '600',
    marginTop: 2,
    textAlign: 'center',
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
    paddingHorizontal: 8,
    paddingVertical: 4,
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
    paddingVertical: 5,
    borderRadius: 8,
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
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '600',
  },
  itemLatency: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
  },
  itemRemoveBtn: {
    padding: 4,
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
    gap: 5,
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
