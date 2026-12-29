import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  Linking,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import * as MailComposer from 'expo-mail-composer';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { theme } from '../../theme';
import { useTheme } from '../context/ThemeContext';
import {
  contractorEmailStore,
  EmailThread,
  REGISTERED_CONTRACTORS,
} from '../services/contractorEmailStore';
import { complaintsStore, Complaint } from '../services/complaintsStore';
import {
  AnalysisSection,
  buildWrittenSectionSummary,
  loadAnalysisSections,
  summarizeSection,
} from '../services/modelAnalysisService';
import { userSession } from '../services/userSession';

const SUBJECT_TEMPLATES = [
  'Work Order: Urgent Cold-Mix Patch & Barricade',
  'Inspection Notice: Sunken Manhole Frame & Leveling',
  'Inquiry: Asphalt Curing Status & Traffic Clearance',
  'Quality Audit: Bitumen Density & Compaction Test',
  'Emergency Alert: Road Shoulder Cavity & Warning Cones',
];

const STATUS_PRESETS = [
  { label: 'Site Cleared & Tack Coat Applied', progress: 25, material: 'Rapid Setting Emulsion RS-1' },
  { label: 'Base Excavation & Sub-Grade Prep', progress: 50, material: 'Crushed Aggregate + Tack Coat' },
  { label: 'Hot-Mix Patching & Roller Compaction', progress: 75, material: 'Bitumen VG-30 + Crushed Stone' },
  { label: 'Work Completed & Ready for Audit', progress: 100, material: 'Asphalt Concrete Cured Flush' },
];

export function AdminEmailsScreen({ navigation, route }: any) {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();

  const [threads, setThreads] = useState<EmailThread[]>(contractorEmailStore.getThreads());
  const [complaints, setComplaints] = useState<Complaint[]>(complaintsStore.getComplaints());
  const [analysisSections, setAnalysisSections] = useState<AnalysisSection[]>([]);

  const [selectedThread, setSelectedThread] = useState<EmailThread | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<'all' | 'awaiting' | 'replied' | 'emergency'>('all');

  // Compose Work Order Modal State
  const [isComposeVisible, setIsComposeVisible] = useState(false);
  const [composeContractorId, setComposeContractorId] = useState(REGISTERED_CONTRACTORS[0].id);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composePriority, setComposePriority] = useState<'Emergency' | 'High' | 'Standard'>('High');
  const [composeComplaintId, setComposeComplaintId] = useState('');
  const [composeSectionId, setComposeSectionId] = useState('');
  const [composeRoadLocation, setComposeRoadLocation] = useState('');

  // Thread Detail Action State
  const [replyMode, setReplyMode] = useState<'admin' | 'contractor'>('admin');
  const [adminFollowUpBody, setAdminFollowUpBody] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [replyStatusLabel, setReplyStatusLabel] = useState(STATUS_PRESETS[2].label);
  const [replyProgress, setReplyProgress] = useState(75);
  const [replyMaterial, setReplyMaterial] = useState('Bitumen VG-30 + Crushed Aggregate');
  const [replyEta, setReplyEta] = useState('Today before evening peak (4:30 PM)');

  const refreshAnalysisSections = useCallback(async () => {
    try {
      const loaded = await loadAnalysisSections();
      setAnalysisSections(loaded.filter((sec) => summarizeSection(sec).analyzedCount > 0));
    } catch {
      setAnalysisSections([]);
    }
  }, []);

  useEffect(() => {
    refreshAnalysisSections();
  }, [refreshAnalysisSections]);

  // Pre-load compose form when opened from Contractor or Complaint screens
  useEffect(() => {
    if (route?.params?.prefillContractorId) {
      setComposeContractorId(route.params.prefillContractorId);
      setIsComposeVisible(true);
    }
    if (route?.params?.prefillComplaintId) {
      const comp = complaintsStore.getComplaintById(route.params.prefillComplaintId);
      if (comp) {
        applyComplaintToCompose(comp);
        setIsComposeVisible(true);
      }
    }
  }, [route?.params]);

  useEffect(() => {
    const unsubEmails = contractorEmailStore.subscribe(() => {
      setThreads([...contractorEmailStore.getThreads()]);
      if (selectedThread) {
        const updated = contractorEmailStore.getThreadById(selectedThread.threadId);
        setSelectedThread(updated ? { ...updated } : null);
      }
    });
    const unsubComplaints = complaintsStore.subscribe(() => {
      setComplaints([...complaintsStore.getComplaints()]);
    });
    return () => {
      unsubEmails();
      unsubComplaints();
    };
  }, [selectedThread]);

  const adminSession = userSession.getSession();
  const adminDisplayName = adminSession?.username || 'DPW Road Admin';
  const adminDisplayEmail = adminSession?.email || 'admin.roads@nashikmunicipal.gov.in';

  const applyComplaintToCompose = (comp: Complaint) => {
    setComposeSectionId('');
    setComposeComplaintId(comp.id);
    setComposeRoadLocation(comp.location.street);
    setComposePriority(
      comp.severity === 'Critical' ? 'Emergency' : comp.severity === 'Moderate' ? 'High' : 'Standard'
    );
    setComposeSubject(
      `Work Order #${comp.id}: ${comp.category} Repair on ${comp.location.street.split('(')[0].trim()}`
    );
    setComposeBody(
      `Dear Contractor,\n\nMunicipal inspection confirms a verified road defect (${comp.title}) at ${comp.location.street}.\n\n` +
        `Category: ${comp.category}\nSeverity: ${comp.severity}\nWard: ${comp.location.ward}\n` +
        `Coordinates: ${comp.location.latitude}, ${comp.location.longitude}\n\n` +
        `Please review the location and dispatch your repair unit with appropriate patching materials.`
    );
  };

  const applySectionToCompose = (section: AnalysisSection) => {
    const written = buildWrittenSectionSummary(section);
    if (!written) return;
    setComposeComplaintId('');
    setComposeSectionId(section.id);
    setComposeRoadLocation(section.name);
    setComposePriority(
      written.conditionTone === 'critical'
        ? 'Emergency'
        : written.conditionTone === 'moderate'
        ? 'High'
        : 'Standard'
    );
    setComposeSubject(`AI Inspection Work Order: ${section.name} (${written.conditionLabel})`);
    setComposeBody(
      `Dear Contractor,\n\nPlease find the AI Road Damage Inspection summary for "${section.name}":\n\n` +
        `${written.overviewText}\n\nKey Findings:\n` +
        `${written.findings.map((f) => `- ${f}`).join('\n')}\n\n` +
        `Action Required:\n${written.recommendation}\n\nPlease reply with your schedule and repair confirmation.`
    );
  };

  const openComposeModal = () => {
    refreshAnalysisSections();
    setIsComposeVisible(true);
  };

  const resetComposeForm = () => {
    setIsComposeVisible(false);
    setComposeSubject('');
    setComposeBody('');
    setComposeComplaintId('');
    setComposeSectionId('');
    setComposeRoadLocation('');
    setComposePriority('High');
  };

  const recordDispatchedOrder = (contractorName: string) => {
    contractorEmailStore.sendAdminEmail({
      contractorId: composeContractorId,
      subject: composeSubject.trim(),
      body: composeBody.trim(),
      complaintId: composeComplaintId || undefined,
      roadLocation: composeRoadLocation.trim() || undefined,
      priority: composePriority,
    });
    if (composeComplaintId) {
      complaintsStore.updateComplaintStatus(composeComplaintId, 'assigned', contractorName);
    }
    resetComposeForm();
  };

  const handleSendAdminEmail = async () => {
    if (!composeSubject.trim() || !composeBody.trim()) {
      Alert.alert('Required Fields', 'Please enter both an email subject line and message body.');
      return;
    }

    const contractor = contractorEmailStore.getContractorById(composeContractorId);
    if (!contractor) return;

    const fullEmailBody = [
      composeBody.trim(),
      '',
      '---',
      `Location: ${composeRoadLocation.trim() || 'Municipal Road Zone'}`,
      composeComplaintId ? `Complaint ID: ${composeComplaintId}` : '',
      `Priority: ${composePriority}`,
      '',
      `Dispatched by ${adminDisplayName}`,
      adminDisplayEmail,
    ]
      .filter(Boolean)
      .join('\n');

    const isAvailable = await MailComposer.isAvailableAsync();

    if (isAvailable) {
      const result = await MailComposer.composeAsync({
        recipients: [contractor.email],
        subject: composeSubject.trim(),
        body: fullEmailBody,
        isHtml: false,
      });

      if (result.status === MailComposer.MailComposerStatus.SENT) {
        recordDispatchedOrder(contractor.name);
        Alert.alert('Work Order Sent', `Delivered to ${contractor.name} (${contractor.email}).`);
      } else if (result.status === MailComposer.MailComposerStatus.SAVED) {
        recordDispatchedOrder(contractor.name);
        Alert.alert('Saved as Draft', 'Email draft saved and work order logged in portal.');
      } else {
        Alert.alert(
          'Email Cancelled',
          'Device mail composer was closed. Do you still want to log this work order in the portal?',
          [
            { text: 'Keep Editing', style: 'cancel' },
            {
              text: 'Log in Portal',
              onPress: () => recordDispatchedOrder(contractor.name),
            },
          ]
        );
      }
    } else {
      const subject = encodeURIComponent(composeSubject.trim());
      const body = encodeURIComponent(fullEmailBody);
      Linking.openURL(`mailto:${contractor.email}?subject=${subject}&body=${body}`).catch(() => {});
      recordDispatchedOrder(contractor.name);
      Alert.alert('Work Order Logged', `Recorded in portal for ${contractor.name}.`);
    }
  };

  const handleSendAdminFollowUp = async () => {
    if (!selectedThread) return;
    if (!adminFollowUpBody.trim()) {
      Alert.alert('Required Message', 'Enter a follow-up message for the contractor.');
      return;
    }

    const fullBody = [
      adminFollowUpBody.trim(),
      '',
      `Re: ${selectedThread.subject}`,
      selectedThread.complaintId ? `Complaint Ref: ${selectedThread.complaintId}` : '',
      selectedThread.roadLocation ? `Location: ${selectedThread.roadLocation}` : '',
      '',
      adminDisplayName,
      adminDisplayEmail,
    ]
      .filter(Boolean)
      .join('\n');

    const isAvailable = await MailComposer.isAvailableAsync();
    if (isAvailable) {
      const result = await MailComposer.composeAsync({
        recipients: [selectedThread.contractorEmail],
        subject: selectedThread.subject.startsWith('Re: ')
          ? selectedThread.subject
          : `Re: ${selectedThread.subject}`,
        body: fullBody,
        isHtml: false,
      });

      if (
        result.status === MailComposer.MailComposerStatus.SENT ||
        result.status === MailComposer.MailComposerStatus.SAVED
      ) {
        contractorEmailStore.sendAdminFollowUp({
          threadId: selectedThread.threadId,
          body: adminFollowUpBody.trim(),
        });
        setAdminFollowUpBody('');
        Alert.alert(
          result.status === MailComposer.MailComposerStatus.SENT ? 'Follow-Up Sent' : 'Draft Saved',
          `Follow-up recorded for ${selectedThread.contractorName}.`
        );
      } else {
        Alert.alert(
          'Mail Cancelled',
          'Save this follow-up note inside the portal thread anyway?',
          [
            { text: 'Discard', style: 'cancel' },
            {
              text: 'Save Note',
              onPress: () => {
                contractorEmailStore.sendAdminFollowUp({
                  threadId: selectedThread.threadId,
                  body: adminFollowUpBody.trim(),
                });
                setAdminFollowUpBody('');
              },
            },
          ]
        );
      }
    } else {
      const subject = encodeURIComponent(
        selectedThread.subject.startsWith('Re: ') ? selectedThread.subject : `Re: ${selectedThread.subject}`
      );
      const body = encodeURIComponent(fullBody);
      Linking.openURL(`mailto:${selectedThread.contractorEmail}?subject=${subject}&body=${body}`).catch(() => {});
      contractorEmailStore.sendAdminFollowUp({
        threadId: selectedThread.threadId,
        body: adminFollowUpBody.trim(),
      });
      setAdminFollowUpBody('');
      Alert.alert('Follow-Up Logged', `Follow-up recorded for ${selectedThread.contractorName}.`);
    }
  };

  const handleLogContractorUpdate = () => {
    if (!selectedThread) return;
    if (!replyBody.trim()) {
      Alert.alert('Missing Details', 'Enter the summary received from the contractor.');
      return;
    }

    contractorEmailStore.replyAsContractor({
      threadId: selectedThread.threadId,
      replyBody: replyBody.trim(),
      statusLabel: replyStatusLabel,
      progressPercent: replyProgress,
      materialUsed: replyMaterial.trim() || undefined,
      completionEta: replyEta.trim() || undefined,
    });

    if (selectedThread.complaintId) {
      complaintsStore.updateComplaintStatus(
        selectedThread.complaintId,
        replyProgress >= 100 ? 'resolved' : 'in-progress',
        selectedThread.contractorName
      );
    }

    setReplyBody('');
    Alert.alert(
      'Contractor Update Logged',
      `Recorded ${replyProgress}% progress${selectedThread.complaintId ? ` and synced ${selectedThread.complaintId}` : ''}.`
    );
  };

  const handleMarkCompleted = (thread: EmailThread) => {
    Alert.alert('Mark Work Completed', `Confirm completion for "${thread.subject}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Mark Completed',
        onPress: () => {
          contractorEmailStore.markThreadCompleted(thread.threadId);
          if (thread.complaintId) {
            complaintsStore.updateComplaintStatus(thread.complaintId, 'resolved', thread.contractorName);
          }
        },
      },
    ]);
  };

  const handleDeleteThread = (thread: EmailThread) => {
    Alert.alert('Delete Thread', 'Remove this email thread from the dispatch log?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          contractorEmailStore.deleteThread(thread.threadId);
          setSelectedThread(null);
        },
      },
    ]);
  };

  const handleOpenNativeMail = async (thread: EmailThread) => {
    const isAvailable = await MailComposer.isAvailableAsync();
    const body = [
      `Regarding: ${thread.subject}`,
      '',
      thread.complaintId ? `Complaint Ref: ${thread.complaintId}` : '',
      thread.roadLocation ? `Location: ${thread.roadLocation}` : '',
      `Priority: ${thread.priority}`,
    ]
      .filter(Boolean)
      .join('\n');

    if (isAvailable) {
      await MailComposer.composeAsync({
        recipients: [thread.contractorEmail],
        subject: thread.subject,
        body,
        isHtml: false,
      });
    } else {
      const subject = encodeURIComponent(thread.subject);
      const encodedBody = encodeURIComponent(body);
      Linking.openURL(`mailto:${thread.contractorEmail}?subject=${subject}&body=${encodedBody}`).catch(() => {
        Alert.alert('Email Client', `Contractor email: ${thread.contractorEmail}`);
      });
    }
  };

  // Metrics
  const totalThreads = threads.length;
  const awaitingCount = threads.filter((t) => t.status === 'awaiting_reply').length;
  const repliedCount = threads.filter(
    (t) => t.status === 'contractor_replied' || t.status === 'work_completed'
  ).length;
  const emergencyCount = threads.filter((t) => t.priority === 'Emergency').length;

  // Filtered Threads
  const filteredThreads = threads.filter((t) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      t.contractorName.toLowerCase().includes(q) ||
      t.subject.toLowerCase().includes(q) ||
      (t.complaintId && t.complaintId.toLowerCase().includes(q)) ||
      (t.roadLocation && t.roadLocation.toLowerCase().includes(q));

    if (!matchesSearch) return false;
    if (activeFilter === 'awaiting') return t.status === 'awaiting_reply';
    if (activeFilter === 'replied')
      return t.status === 'contractor_replied' || t.status === 'work_completed';
    if (activeFilter === 'emergency') return t.priority === 'Emergency';
    return true;
  });

  const canGoBack = navigation?.canGoBack?.() ?? false;

  return (
    <View
      style={[
        styles.container,
        { paddingTop: insets.top, backgroundColor: isDark ? '#000000' : '#ffffff' },
      ]}
    >
      {/* Screen Header */}
      <View
        style={[
          styles.header,
          {
            backgroundColor: isDark ? '#000000' : '#ffffff',
            borderBottomColor: isDark ? '#18181b' : '#e4e4e7',
          },
        ]}
      >
        <View style={styles.headerLeft}>
          {canGoBack && (
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              style={[styles.backBtn, { backgroundColor: isDark ? '#18181b' : '#f4f4f5' }]}
            >
              <MaterialIcons name="arrow-back" size={20} color={isDark ? '#ffffff' : '#09090b'} />
            </TouchableOpacity>
          )}
          <View style={{ flex: 1 }}>
            <View style={styles.titleRow}>
              <Text style={[styles.headerTitle, { color: isDark ? '#ffffff' : '#09090b' }]} numberOfLines={1}>
                Work Order Mail
              </Text>
              <View style={styles.officialBadge}>
                <Text style={styles.officialBadgeText}>DPW</Text>
              </View>
            </View>
            <Text style={[styles.headerSubtitle, { color: isDark ? '#a1a1aa' : '#52525b' }]} numberOfLines={1}>
              Contractor Dispatches & Updates
            </Text>
          </View>
        </View>

        <TouchableOpacity style={styles.composeHeaderBtn} onPress={openComposeModal}>
          <MaterialIcons name="edit" size={15} color="#ffffff" />
          <Text style={styles.composeHeaderBtnText}>Compose</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* KPI Strip */}
        <View style={styles.statsStrip}>
          <View
            style={[
              styles.statBox,
              { backgroundColor: isDark ? '#000000' : '#ffffff', borderColor: isDark ? '#18181b' : '#e4e4e7' },
            ]}
          >
            <Text style={[styles.statNum, { color: isDark ? '#ffffff' : '#09090b' }]}>{totalThreads}</Text>
            <Text style={[styles.statLabel, { color: isDark ? '#a1a1aa' : '#52525b' }]}>Total</Text>
          </View>
          <View
            style={[
              styles.statBox,
              { backgroundColor: isDark ? '#000000' : '#ffffff', borderColor: isDark ? '#18181b' : '#e4e4e7' },
            ]}
          >
            <Text style={[styles.statNum, { color: theme.colors.warningAmber }]}>{awaitingCount}</Text>
            <Text style={[styles.statLabel, { color: isDark ? '#a1a1aa' : '#52525b' }]}>Awaiting</Text>
          </View>
          <View
            style={[
              styles.statBox,
              { backgroundColor: isDark ? '#000000' : '#ffffff', borderColor: isDark ? '#18181b' : '#e4e4e7' },
            ]}
          >
            <Text style={[styles.statNum, { color: theme.colors.tertiary }]}>{repliedCount}</Text>
            <Text style={[styles.statLabel, { color: isDark ? '#a1a1aa' : '#52525b' }]}>Active/Done</Text>
          </View>
          <View
            style={[
              styles.statBox,
              { backgroundColor: isDark ? '#000000' : '#ffffff', borderColor: isDark ? '#18181b' : '#e4e4e7' },
            ]}
          >
            <Text style={[styles.statNum, { color: theme.colors.error }]}>{emergencyCount}</Text>
            <Text style={[styles.statLabel, { color: isDark ? '#a1a1aa' : '#52525b' }]}>Emergency</Text>
          </View>
        </View>

        {/* Search Input */}
        <View
          style={[
            styles.searchBar,
            { backgroundColor: isDark ? '#18181b' : '#f4f4f5', borderColor: isDark ? '#27272a' : '#e4e4e7' },
          ]}
        >
          <MaterialIcons name="search" size={20} color={isDark ? '#a1a1aa' : '#71717a'} />
          <TextInput
            style={[styles.searchInput, { color: isDark ? '#ffffff' : '#09090b' }]}
            placeholder="Search contractor, road, complaint ID..."
            placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          {searchQuery ? (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <MaterialIcons name="close" size={18} color={isDark ? '#a1a1aa' : '#71717a'} />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Filter Pills */}
        <View style={styles.filterPillsRow}>
          {[
            { id: 'all', label: 'All' },
            { id: 'awaiting', label: `Awaiting (${awaitingCount})` },
            { id: 'replied', label: `Replied (${repliedCount})` },
            { id: 'emergency', label: `Emergency (${emergencyCount})` },
          ].map((f) => (
            <TouchableOpacity
              key={f.id}
              style={[
                styles.filterPill,
                activeFilter === f.id && styles.filterPillActive,
                isDark && activeFilter !== f.id && { backgroundColor: '#18181b', borderColor: '#27272a' },
              ]}
              onPress={() => setActiveFilter(f.id as any)}
            >
              <Text
                style={[
                  styles.filterPillText,
                  activeFilter === f.id && styles.filterPillTextActive,
                  isDark && activeFilter !== f.id && { color: '#a1a1aa' },
                ]}
              >
                {f.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Email Threads List */}
        <View style={styles.threadsContainer}>
          {filteredThreads.length === 0 ? (
            <View
              style={[
                styles.emptyBox,
                { backgroundColor: isDark ? '#000000' : '#ffffff', borderColor: isDark ? '#18181b' : '#e4e4e7' },
              ]}
            >
              <MaterialIcons name="mail-outline" size={42} color={theme.colors.secondary} />
              <Text style={[styles.emptyTitle, { color: isDark ? '#ffffff' : '#09090b' }]}>
                No Correspondence Found
              </Text>
              <Text style={[styles.emptySub, { color: isDark ? '#a1a1aa' : '#52525b' }]}>
                Dispatch a work order email to any registered road repair contractor.
              </Text>
              <TouchableOpacity style={styles.emptyComposeBtn} onPress={openComposeModal}>
                <MaterialIcons name="send" size={16} color="#ffffff" />
                <Text style={styles.emptyComposeBtnText}>Compose Work Order</Text>
              </TouchableOpacity>
            </View>
          ) : (
            filteredThreads.map((thread) => {
              const lastMsg = thread.messages[thread.messages.length - 1];
              const isContractorLast = lastMsg.sender === 'contractor';

              return (
                <TouchableOpacity
                  key={thread.threadId}
                  style={[
                    styles.threadCard,
                    { backgroundColor: isDark ? '#000000' : '#ffffff', borderColor: isDark ? '#18181b' : '#e4e4e7' },
                  ]}
                  activeOpacity={0.85}
                  onPress={() => setSelectedThread(thread)}
                >
                  <View style={styles.threadCardTop}>
                    <View style={styles.contractorHeaderRow}>
                      <View style={styles.contractorAvatar}>
                        <MaterialIcons name="business" size={18} color="#ffffff" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[styles.threadContractorName, { color: isDark ? '#ffffff' : '#09090b' }]}
                          numberOfLines={1}
                        >
                          {thread.contractorName}
                        </Text>
                        <Text
                          style={[styles.threadContractorEmail, { color: isDark ? '#a1a1aa' : '#52525b' }]}
                          numberOfLines={1}
                        >
                          {thread.contractorEmail}
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.priorityPill,
                          thread.priority === 'Emergency'
                            ? styles.priorityEmergency
                            : thread.priority === 'High'
                            ? styles.priorityHigh
                            : styles.priorityStandard,
                        ]}
                      >
                        <Text style={styles.priorityPillText}>{thread.priority.toUpperCase()}</Text>
                      </View>
                    </View>

                    <Text style={[styles.threadSubject, { color: isDark ? '#ffffff' : '#09090b' }]}>
                      {thread.subject}
                    </Text>

                    {thread.roadLocation || thread.complaintId ? (
                      <View style={[styles.locationChip, { backgroundColor: isDark ? '#18181b' : '#f4f4f5' }]}>
                        <MaterialIcons name="place" size={13} color={theme.colors.primary} />
                        <Text
                          style={[styles.locationChipText, { color: isDark ? '#a1a1aa' : '#52525b', flexShrink: 1 }]}
                          numberOfLines={1}
                        >
                          {thread.complaintId ? `${thread.complaintId}` : ''}
                          {thread.complaintId && thread.roadLocation ? ' • ' : ''}
                          {thread.roadLocation || ''}
                        </Text>
                      </View>
                    ) : null}

                    <View
                      style={[
                        styles.lastMessageSnippetBox,
                        { backgroundColor: isDark ? '#09090b' : '#fafafa' },
                      ]}
                    >
                      <View style={styles.snippetHeaderRow}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <MaterialIcons
                            name={isContractorLast ? 'engineering' : 'admin-panel-settings'}
                            size={14}
                            color={isContractorLast ? theme.colors.tertiary : theme.colors.primary}
                          />
                          <Text
                            style={[
                              styles.snippetSenderName,
                              { color: isContractorLast ? theme.colors.tertiary : theme.colors.primary },
                            ]}
                          >
                            {isContractorLast ? 'Contractor Update:' : 'Admin Dispatched:'}
                          </Text>
                        </View>
                        <Text style={[styles.snippetTime, { color: isDark ? '#71717a' : '#a1a1aa' }]}>
                          {lastMsg.timestamp}
                        </Text>
                      </View>
                      <Text
                        style={[styles.snippetBodyText, { color: isDark ? '#d4d4d8' : '#3f3f46' }]}
                        numberOfLines={2}
                      >
                        {lastMsg.body}
                      </Text>
                    </View>

                    {lastMsg.constructionUpdate ? (
                      <View
                        style={[
                          styles.constructionTelemetryPill,
                          { backgroundColor: isDark ? '#064e3b22' : '#ecfdf5', borderColor: '#05966933' },
                        ]}
                      >
                        <MaterialIcons name="construction" size={14} color="#10b981" />
                        <Text style={[styles.constructionTelemetryText, { flexShrink: 1 }]} numberOfLines={1}>
                          {lastMsg.constructionUpdate.progressPercent}% •{' '}
                          {lastMsg.constructionUpdate.statusLabel}
                        </Text>
                      </View>
                    ) : null}

                    <View
                      style={[styles.threadFooter, { borderTopColor: isDark ? '#18181b' : '#e4e4e7' }]}
                    >
                      <View style={styles.statusIndicatorRow}>
                        <View
                          style={[
                            styles.statusDot,
                            {
                              backgroundColor:
                                thread.status === 'awaiting_reply'
                                  ? theme.colors.warningAmber
                                  : theme.colors.tertiary,
                            },
                          ]}
                        />
                        <Text
                          style={[
                            styles.statusIndicatorText,
                            {
                              color:
                                thread.status === 'awaiting_reply'
                                  ? theme.colors.warningAmber
                                  : theme.colors.tertiary,
                            },
                          ]}
                        >
                          {thread.status === 'awaiting_reply'
                            ? 'Awaiting Reply'
                            : thread.status === 'work_completed'
                            ? 'Work Completed'
                            : 'Contractor Replied'}
                        </Text>
                      </View>

                      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                        <TouchableOpacity
                          style={[
                            styles.threadNativeMailBtn,
                            { backgroundColor: isDark ? '#18181b' : '#f4f4f5' },
                          ]}
                          onPress={() => handleOpenNativeMail(thread)}
                        >
                          <MaterialIcons name="mail" size={14} color={theme.colors.primary} />
                          <Text style={styles.threadNativeMailBtnText}>Mail App</Text>
                        </TouchableOpacity>

                        <View style={styles.openThreadBtn}>
                          <Text style={styles.openThreadBtnText}>Open</Text>
                          <MaterialIcons name="chevron-right" size={16} color={theme.colors.primary} />
                        </View>
                      </View>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })
          )}
        </View>

        <View style={{ height: 96 }} />
      </ScrollView>

      {/* THREAD DETAIL MODAL */}
      <Modal
        visible={!!selectedThread}
        animationType="slide"
        onRequestClose={() => setSelectedThread(null)}
      >
        {selectedThread && (
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={[styles.modalContainer, { backgroundColor: isDark ? '#000000' : '#ffffff' }]}
          >
            {/* Modal Header */}
            <View
              style={[
                styles.modalHeader,
                {
                  paddingTop: insets.top + 8,
                  backgroundColor: isDark ? '#000000' : '#ffffff',
                  borderBottomColor: isDark ? '#18181b' : '#e4e4e7',
                },
              ]}
            >
              <TouchableOpacity
                onPress={() => setSelectedThread(null)}
                style={[styles.modalBackBtn, { backgroundColor: isDark ? '#18181b' : '#f4f4f5' }]}
              >
                <MaterialIcons name="arrow-back" size={20} color={isDark ? '#ffffff' : '#09090b'} />
              </TouchableOpacity>
              <View style={{ flex: 1 }}>
                <Text
                  style={[styles.modalHeaderTitle, { color: isDark ? '#ffffff' : '#09090b' }]}
                  numberOfLines={1}
                >
                  {selectedThread.contractorName}
                </Text>
                <Text
                  style={[styles.modalHeaderSub, { color: isDark ? '#a1a1aa' : '#52525b' }]}
                  numberOfLines={1}
                >
                  {selectedThread.subject}
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.mailClientHeaderBtn, { backgroundColor: isDark ? '#18181b' : '#f4f4f5' }]}
                onPress={() => handleOpenNativeMail(selectedThread)}
              >
                <MaterialIcons name="open-in-new" size={16} color={theme.colors.primary} />
                <Text style={styles.mailClientHeaderText}>Mail</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBackBtn, { backgroundColor: isDark ? '#18181b' : '#fef2f2' }]}
                onPress={() => handleDeleteThread(selectedThread)}
              >
                <MaterialIcons name="delete-outline" size={18} color={theme.colors.error} />
              </TouchableOpacity>
            </View>

            <ScrollView
              contentContainerStyle={styles.modalScrollContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {/* Thread Metadata Banner */}
              <View
                style={[
                  styles.threadMetaBanner,
                  {
                    backgroundColor: isDark ? '#09090b' : '#f4f4f5',
                    borderColor: isDark ? '#18181b' : '#e4e4e7',
                  },
                ]}
              >
                <View style={styles.metaRow}>
                  <Text style={[styles.metaLabel, { color: isDark ? '#71717a' : '#52525b' }]}>
                    Contractor:
                  </Text>
                  <Text
                    style={[styles.metaVal, { color: isDark ? '#ffffff' : '#09090b', flexShrink: 1 }]}
                    numberOfLines={1}
                  >
                    {selectedThread.contractorName}
                  </Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={[styles.metaLabel, { color: isDark ? '#71717a' : '#52525b' }]}>Email:</Text>
                  <Text style={[styles.metaVal, { color: theme.colors.primary }]}>
                    {selectedThread.contractorEmail}
                  </Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={[styles.metaLabel, { color: isDark ? '#71717a' : '#52525b' }]}>Phone:</Text>
                  <TouchableOpacity
                    onPress={() => Linking.openURL(`tel:${selectedThread.contractorPhone}`).catch(() => {})}
                  >
                    <Text style={[styles.metaVal, { color: theme.colors.primary }]}>
                      {selectedThread.contractorPhone} (Tap to Call)
                    </Text>
                  </TouchableOpacity>
                </View>
                {selectedThread.roadLocation ? (
                  <View style={styles.metaRow}>
                    <Text style={[styles.metaLabel, { color: isDark ? '#71717a' : '#52525b' }]}>
                      Location:
                    </Text>
                    <Text
                      style={[styles.metaVal, { color: isDark ? '#ffffff' : '#09090b', flexShrink: 1 }]}
                      numberOfLines={1}
                    >
                      {selectedThread.roadLocation}
                    </Text>
                  </View>
                ) : null}
                {selectedThread.complaintId ? (
                  <View style={styles.metaRow}>
                    <Text style={[styles.metaLabel, { color: isDark ? '#71717a' : '#52525b' }]}>
                      Complaint:
                    </Text>
                    <TouchableOpacity
                      onPress={() => {
                        const cid = selectedThread.complaintId;
                        setSelectedThread(null);
                        navigation.navigate('AdminComplaintDetail', { complaintId: cid });
                      }}
                    >
                      <Text style={[styles.metaVal, { color: theme.colors.primary, fontWeight: '700' }]}>
                        {selectedThread.complaintId} • View Details →
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : null}

                {selectedThread.status !== 'work_completed' && (
                  <TouchableOpacity
                    style={styles.markCompleteBtn}
                    onPress={() => handleMarkCompleted(selectedThread)}
                  >
                    <MaterialIcons name="check-circle" size={16} color="#ffffff" />
                    <Text style={styles.markCompleteBtnText}>Mark Work Order Completed</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Message History List */}
              <Text style={[styles.sectionHeading, { color: isDark ? '#a1a1aa' : '#52525b' }]}>
                CORRESPONDENCE TIMELINE
              </Text>

              {selectedThread.messages.map((msg, idx) => {
                const isAdmin = msg.sender === 'admin';

                return (
                  <View
                    key={msg.id || idx}
                    style={[
                      styles.messageBubbleCard,
                      isAdmin ? styles.adminBubble : styles.contractorBubble,
                      {
                        backgroundColor: isAdmin
                          ? isDark
                            ? '#0f172a'
                            : '#eff6ff'
                          : isDark
                          ? '#064e3b22'
                          : '#f0fdf4',
                        borderColor: isAdmin
                          ? isDark
                            ? '#1e3a8a'
                            : '#bfdbfe'
                          : isDark
                          ? '#065f46'
                          : '#bbf7d0',
                      },
                    ]}
                  >
                    <View style={styles.bubbleHeaderRow}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                        <View
                          style={[
                            styles.bubbleSenderAvatar,
                            { backgroundColor: isAdmin ? theme.colors.primary : '#10b981' },
                          ]}
                        >
                          <MaterialIcons
                            name={isAdmin ? 'admin-panel-settings' : 'engineering'}
                            size={14}
                            color="#ffffff"
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text
                            style={[styles.bubbleSenderName, { color: isDark ? '#ffffff' : '#09090b' }]}
                            numberOfLines={1}
                          >
                            {msg.senderName}
                          </Text>
                          <Text
                            style={[styles.bubbleSenderEmail, { color: isDark ? '#94a3b8' : '#64748b' }]}
                            numberOfLines={1}
                          >
                            {msg.senderEmail}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.bubbleTimestamp, { color: isDark ? '#94a3b8' : '#64748b' }]}>
                        {msg.timestamp}
                      </Text>
                    </View>

                    <Text style={[styles.bubbleSubject, { color: isDark ? '#ffffff' : '#09090b' }]}>
                      {msg.subject}
                    </Text>

                    <Text style={[styles.bubbleBodyText, { color: isDark ? '#f1f5f9' : '#1e293b' }]}>
                      {msg.body}
                    </Text>

                    {msg.constructionUpdate ? (
                      <View
                        style={[
                          styles.telemetryBox,
                          {
                            backgroundColor: isDark ? '#000000' : '#ffffff',
                            borderColor: isDark ? '#05966955' : '#86efac',
                          },
                        ]}
                      >
                        <View style={styles.telemetryHeaderRow}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                            <MaterialIcons name="construction" size={16} color="#10b981" />
                            <Text style={[styles.telemetryTitle, { flexShrink: 1 }]} numberOfLines={2}>
                              Repair Progress Update
                            </Text>
                          </View>
                          <View style={styles.progressPill}>
                            <Text style={styles.progressPillText}>
                              {msg.constructionUpdate.progressPercent}% Done
                            </Text>
                          </View>
                        </View>

                        <Text
                          style={[styles.telemetryStatusLabel, { color: isDark ? '#ffffff' : '#09090b' }]}
                        >
                          {msg.constructionUpdate.statusLabel}
                        </Text>

                        {(msg.constructionUpdate.materialUsed || msg.constructionUpdate.completionEta) && (
                          <View style={styles.telemetryDetailsGrid}>
                            {msg.constructionUpdate.materialUsed ? (
                              <View style={styles.telemetryDetailItem}>
                                <Text style={styles.telemetryDetailLabel}>Materials</Text>
                                <Text
                                  style={[styles.telemetryDetailVal, { color: isDark ? '#cbd5e1' : '#334155' }]}
                                >
                                  {msg.constructionUpdate.materialUsed}
                                </Text>
                              </View>
                            ) : null}
                            {msg.constructionUpdate.completionEta ? (
                              <View style={styles.telemetryDetailItem}>
                                <Text style={styles.telemetryDetailLabel}>ETA</Text>
                                <Text
                                  style={[styles.telemetryDetailVal, { color: isDark ? '#cbd5e1' : '#334155' }]}
                                >
                                  {msg.constructionUpdate.completionEta}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                        )}
                      </View>
                    ) : null}
                  </View>
                );
              })}

              {/* ACTION PANEL: Reply as Admin or Log Contractor Update */}
              <View
                style={[
                  styles.replySectionCard,
                  { backgroundColor: isDark ? '#000000' : '#ffffff', borderColor: isDark ? '#18181b' : '#e4e4e7' },
                ]}
              >
                <View style={styles.modeToggleRow}>
                  <TouchableOpacity
                    style={[
                      styles.modeToggleBtn,
                      replyMode === 'admin' && styles.modeToggleBtnActive,
                      isDark && replyMode !== 'admin' && { backgroundColor: '#18181b', borderColor: '#27272a' },
                    ]}
                    onPress={() => setReplyMode('admin')}
                  >
                    <MaterialIcons
                      name="send"
                      size={15}
                      color={replyMode === 'admin' ? '#ffffff' : isDark ? '#a1a1aa' : '#52525b'}
                    />
                    <Text
                      style={[
                        styles.modeToggleText,
                        replyMode === 'admin' && styles.modeToggleTextActive,
                        isDark && replyMode !== 'admin' && { color: '#a1a1aa' },
                      ]}
                    >
                      Reply to Contractor
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.modeToggleBtn,
                      replyMode === 'contractor' && styles.modeToggleBtnActiveGreen,
                      isDark &&
                        replyMode !== 'contractor' && { backgroundColor: '#18181b', borderColor: '#27272a' },
                    ]}
                    onPress={() => setReplyMode('contractor')}
                  >
                    <MaterialIcons
                      name="fact-check"
                      size={15}
                      color={replyMode === 'contractor' ? '#ffffff' : isDark ? '#a1a1aa' : '#52525b'}
                    />
                    <Text
                      style={[
                        styles.modeToggleText,
                        replyMode === 'contractor' && styles.modeToggleTextActive,
                        isDark && replyMode !== 'contractor' && { color: '#a1a1aa' },
                      ]}
                    >
                      Log Contractor Reply
                    </Text>
                  </TouchableOpacity>
                </View>

                {replyMode === 'admin' ? (
                  <View style={{ marginTop: 12 }}>
                    <Text style={[styles.replyCardSub, { color: isDark ? '#a1a1aa' : '#52525b' }]}>
                      Send a follow-up email directly to {selectedThread.contractorEmail}.
                    </Text>
                    <TextInput
                      style={[
                        styles.replyTextInput,
                        {
                          backgroundColor: isDark ? '#18181b' : '#f4f4f5',
                          color: isDark ? '#ffffff' : '#09090b',
                          borderColor: isDark ? '#27272a' : '#e4e4e7',
                        },
                      ]}
                      multiline
                      numberOfLines={4}
                      value={adminFollowUpBody}
                      onChangeText={setAdminFollowUpBody}
                      placeholder="Write follow-up instructions, schedule reminder, or inspection feedback..."
                      placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
                    />
                    <TouchableOpacity
                      style={[styles.submitReplyBtn, { backgroundColor: theme.colors.primary }]}
                      onPress={handleSendAdminFollowUp}
                      activeOpacity={0.85}
                    >
                      <MaterialIcons name="send" size={18} color="#ffffff" />
                      <Text style={styles.submitReplyBtnText}>Send Follow-Up Email</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={{ marginTop: 12 }}>
                    <Text style={[styles.replyCardSub, { color: isDark ? '#a1a1aa' : '#52525b' }]}>
                      Record an offline email or phone update received from the contractor in this thread.
                    </Text>

                    <Text style={[styles.presetRowTitle, { color: isDark ? '#d4d4d8' : '#3f3f46' }]}>
                      QUICK STATUS PRESETS:
                    </Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={{ gap: 6, marginBottom: 12 }}
                    >
                      {STATUS_PRESETS.map((p, idx) => (
                        <TouchableOpacity
                          key={idx}
                          style={[
                            styles.statusPresetChip,
                            replyStatusLabel === p.label && styles.statusPresetChipActive,
                            isDark &&
                              replyStatusLabel !== p.label && {
                                backgroundColor: '#18181b',
                                borderColor: '#27272a',
                              },
                          ]}
                          onPress={() => {
                            setReplyStatusLabel(p.label);
                            setReplyProgress(p.progress);
                            setReplyMaterial(p.material);
                            setReplyBody(
                              `Contractor Update: ${p.label}. Material: ${p.material}. Estimated completion: ${replyEta}.`
                            );
                          }}
                        >
                          <Text
                            style={[
                              styles.statusPresetChipText,
                              replyStatusLabel === p.label && styles.statusPresetChipTextActive,
                              isDark && replyStatusLabel !== p.label && { color: '#a1a1aa' },
                            ]}
                          >
                            {p.progress}% • {p.label.split('&')[0].trim()}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>

                    <View style={styles.progressRow}>
                      <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46' }]}>
                        Repair Progress: {replyProgress}%
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {[25, 50, 75, 100].map((pct) => (
                          <TouchableOpacity
                            key={pct}
                            style={[
                              styles.pctBtn,
                              replyProgress === pct && styles.pctBtnActive,
                              isDark &&
                                replyProgress !== pct && {
                                  backgroundColor: '#18181b',
                                  borderColor: '#27272a',
                                },
                            ]}
                            onPress={() => setReplyProgress(pct)}
                          >
                            <Text
                              style={[
                                styles.pctBtnText,
                                replyProgress === pct && styles.pctBtnTextActive,
                                isDark && replyProgress !== pct && { color: '#a1a1aa' },
                              ]}
                            >
                              {pct}%
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </View>

                    <View style={styles.dualFieldRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46' }]}>
                          Material Specs
                        </Text>
                        <TextInput
                          style={[
                            styles.smallInput,
                            {
                              backgroundColor: isDark ? '#18181b' : '#f4f4f5',
                              color: isDark ? '#ffffff' : '#09090b',
                              borderColor: isDark ? '#27272a' : '#e4e4e7',
                            },
                          ]}
                          value={replyMaterial}
                          onChangeText={setReplyMaterial}
                          placeholder="e.g. Bitumen VG-30"
                          placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
                        />
                      </View>

                      <View style={{ flex: 1 }}>
                        <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46' }]}>
                          Completion ETA
                        </Text>
                        <TextInput
                          style={[
                            styles.smallInput,
                            {
                              backgroundColor: isDark ? '#18181b' : '#f4f4f5',
                              color: isDark ? '#ffffff' : '#09090b',
                              borderColor: isDark ? '#27272a' : '#e4e4e7',
                            },
                          ]}
                          value={replyEta}
                          onChangeText={setReplyEta}
                          placeholder="e.g. Today 4:30 PM"
                          placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
                        />
                      </View>
                    </View>

                    <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46', marginTop: 10 }]}>
                      Contractor Response Summary
                    </Text>
                    <TextInput
                      style={[
                        styles.replyTextInput,
                        {
                          backgroundColor: isDark ? '#18181b' : '#f4f4f5',
                          color: isDark ? '#ffffff' : '#09090b',
                          borderColor: isDark ? '#27272a' : '#e4e4e7',
                        },
                      ]}
                      multiline
                      numberOfLines={4}
                      value={replyBody}
                      onChangeText={setReplyBody}
                      placeholder="Log the contractor's update on repair status, materials, or site completion..."
                      placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
                    />

                    <TouchableOpacity
                      style={styles.submitReplyBtn}
                      onPress={handleLogContractorUpdate}
                      activeOpacity={0.85}
                    >
                      <MaterialIcons name="save" size={18} color="#ffffff" />
                      <Text style={styles.submitReplyBtnText}>Save Contractor Update</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>

              <View style={{ height: 40 }} />
            </ScrollView>
          </KeyboardAvoidingView>
        )}
      </Modal>

      {/* COMPOSE NEW WORK ORDER EMAIL MODAL */}
      <Modal
        visible={isComposeVisible}
        animationType="slide"
        onRequestClose={() => setIsComposeVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={[styles.modalContainer, { backgroundColor: isDark ? '#000000' : '#ffffff' }]}
        >
          <View
            style={[
              styles.modalHeader,
              {
                paddingTop: insets.top + 8,
                backgroundColor: isDark ? '#000000' : '#ffffff',
                borderBottomColor: isDark ? '#18181b' : '#e4e4e7',
              },
            ]}
          >
            <TouchableOpacity
              onPress={() => setIsComposeVisible(false)}
              style={[styles.modalBackBtn, { backgroundColor: isDark ? '#18181b' : '#f4f4f5' }]}
            >
              <MaterialIcons name="close" size={20} color={isDark ? '#ffffff' : '#09090b'} />
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text style={[styles.modalHeaderTitle, { color: isDark ? '#ffffff' : '#09090b' }]}>
                Compose Work Order Email
              </Text>
              <Text style={[styles.modalHeaderSub, { color: isDark ? '#a1a1aa' : '#52525b' }]}>
                From {adminDisplayName} ({adminDisplayEmail})
              </Text>
            </View>
          </View>

          <ScrollView
            contentContainerStyle={styles.modalScrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* Contractor Selection */}
            <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46' }]}>
              Select Road Contractor:
            </Text>
            <View style={styles.contractorChipsGrid}>
              {REGISTERED_CONTRACTORS.map((c) => {
                const isSelected = composeContractorId === c.id;
                return (
                  <TouchableOpacity
                    key={c.id}
                    style={[
                      styles.contractorSelectChip,
                      isSelected && styles.contractorSelectChipActive,
                      isDark && !isSelected && { backgroundColor: '#18181b', borderColor: '#27272a' },
                    ]}
                    onPress={() => setComposeContractorId(c.id)}
                  >
                    <View style={styles.contractorSelectIconBox}>
                      <MaterialIcons
                        name="business"
                        size={16}
                        color={isSelected ? '#ffffff' : theme.colors.primary}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.contractorSelectName,
                          isSelected && { color: '#ffffff' },
                          isDark && !isSelected && { color: '#ffffff' },
                        ]}
                        numberOfLines={1}
                      >
                        {c.name}
                      </Text>
                      <Text
                        style={[
                          styles.contractorSelectSub,
                          isSelected && { color: '#bfdbfe' },
                          isDark && !isSelected && { color: '#a1a1aa' },
                        ]}
                        numberOfLines={1}
                      >
                        {c.contactPerson.split('(')[0].trim()} • {c.phone}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Attach AI Inspection Section Report */}
            {analysisSections.length > 0 && (
              <>
                <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46', marginTop: 12 }]}>
                  Attach AI Road Inspection Section (Optional):
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
                >
                  {analysisSections.map((sec) => {
                    const isSelected = composeSectionId === sec.id;
                    const summary = summarizeSection(sec);
                    return (
                      <TouchableOpacity
                        key={sec.id}
                        style={[
                          styles.complaintLinkChip,
                          isSelected && styles.complaintLinkChipActive,
                          isDark && !isSelected && { backgroundColor: '#18181b', borderColor: '#27272a' },
                        ]}
                        onPress={() => {
                          if (isSelected) {
                            setComposeSectionId('');
                          } else {
                            applySectionToCompose(sec);
                          }
                        }}
                      >
                        <MaterialIcons
                          name="insights"
                          size={14}
                          color={isSelected ? '#ffffff' : theme.colors.tertiary}
                        />
                        <Text
                          style={[
                            styles.complaintLinkText,
                            isSelected && { color: '#ffffff' },
                            isDark && !isSelected && { color: '#a1a1aa' },
                          ]}
                        >
                          {sec.name} ({summary.totalDefects} defects)
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </>
            )}

            {/* Link Active Citizen Complaint */}
            <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46', marginTop: 12 }]}>
              Link Citizen Complaint (Optional):
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
            >
              {complaints.map((comp) => {
                const isSelected = composeComplaintId === comp.id;
                return (
                  <TouchableOpacity
                    key={comp.id}
                    style={[
                      styles.complaintLinkChip,
                      isSelected && styles.complaintLinkChipActive,
                      isDark && !isSelected && { backgroundColor: '#18181b', borderColor: '#27272a' },
                    ]}
                    onPress={() => {
                      if (isSelected) {
                        setComposeComplaintId('');
                        setComposeRoadLocation('');
                      } else {
                        applyComplaintToCompose(comp);
                      }
                    }}
                  >
                    <MaterialIcons
                      name="assignment"
                      size={14}
                      color={isSelected ? '#ffffff' : theme.colors.primary}
                    />
                    <Text
                      style={[
                        styles.complaintLinkText,
                        isSelected && { color: '#ffffff' },
                        isDark && !isSelected && { color: '#a1a1aa' },
                      ]}
                    >
                      {comp.id}: {comp.category} ({comp.location.street.split('(')[0].trim().slice(0, 15)})
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Road / Location */}
            <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46', marginTop: 12 }]}>
              Road / Ward Location
            </Text>
            <TextInput
              style={[
                styles.subjectInput,
                {
                  backgroundColor: isDark ? '#18181b' : '#f4f4f5',
                  color: isDark ? '#ffffff' : '#09090b',
                  borderColor: isDark ? '#27272a' : '#e4e4e7',
                },
              ]}
              value={composeRoadLocation}
              onChangeText={setComposeRoadLocation}
              placeholder="e.g. Makhmalabad Naka, Ward 8"
              placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
            />

            {/* Priority Selection */}
            <View style={{ marginTop: 12 }}>
              <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46' }]}>Priority Level</Text>
              <View style={styles.prioritySelectorRow}>
                {(['Emergency', 'High', 'Standard'] as const).map((p) => (
                  <TouchableOpacity
                    key={p}
                    style={[
                      styles.prioritySelectBtn,
                      composePriority === p &&
                        (p === 'Emergency'
                          ? styles.priorityEmergencyBtnActive
                          : p === 'High'
                          ? styles.priorityHighBtnActive
                          : styles.priorityStandardBtnActive),
                      isDark && composePriority !== p && { backgroundColor: '#18181b', borderColor: '#27272a' },
                    ]}
                    onPress={() => setComposePriority(p)}
                  >
                    <Text
                      style={[
                        styles.prioritySelectBtnText,
                        composePriority === p && { color: '#ffffff', fontWeight: '700' },
                        isDark && composePriority !== p && { color: '#a1a1aa' },
                      ]}
                    >
                      {p}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* Quick Subject Templates */}
            <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46', marginTop: 14 }]}>
              Quick Subject Templates:
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {SUBJECT_TEMPLATES.map((tmpl, idx) => (
                <TouchableOpacity
                  key={idx}
                  style={[styles.templateChip, isDark && { backgroundColor: '#18181b', borderColor: '#27272a' }]}
                  onPress={() => setComposeSubject(tmpl)}
                >
                  <Text style={[styles.templateChipText, isDark && { color: '#a1a1aa' }]}>{tmpl}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {/* Subject Input */}
            <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46', marginTop: 12 }]}>
              Email Subject Line
            </Text>
            <TextInput
              style={[
                styles.subjectInput,
                {
                  backgroundColor: isDark ? '#18181b' : '#f4f4f5',
                  color: isDark ? '#ffffff' : '#09090b',
                  borderColor: isDark ? '#27272a' : '#e4e4e7',
                },
              ]}
              value={composeSubject}
              onChangeText={setComposeSubject}
              placeholder="e.g. Work Order: Immediate Hot-Mix Patch on Makhmalabad Naka"
              placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
            />

            {/* Email Body */}
            <Text style={[styles.fieldLabel, { color: isDark ? '#d4d4d8' : '#3f3f46', marginTop: 12 }]}>
              Official Email Body & Instructions
            </Text>
            <TextInput
              style={[
                styles.composeBodyInput,
                {
                  backgroundColor: isDark ? '#18181b' : '#f4f4f5',
                  color: isDark ? '#ffffff' : '#09090b',
                  borderColor: isDark ? '#27272a' : '#e4e4e7',
                },
              ]}
              multiline
              numberOfLines={6}
              value={composeBody}
              onChangeText={setComposeBody}
              placeholder="Write detailed work order instructions, material specs, and timeline..."
              placeholderTextColor={isDark ? '#71717a' : '#a1a1aa'}
            />

            {/* Dispatch Button */}
            <TouchableOpacity
              style={styles.dispatchSubmitBtn}
              onPress={handleSendAdminEmail}
              activeOpacity={0.85}
            >
              <MaterialIcons name="send" size={20} color="#ffffff" />
              <Text style={styles.dispatchSubmitBtnText}>Dispatch Work Order Email</Text>
            </TouchableOpacity>

            <View style={{ height: 40 }} />
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  officialBadge: {
    backgroundColor: '#0284c7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  officialBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: 0.5,
  },
  headerSubtitle: {
    fontSize: 11,
    marginTop: 2,
  },
  composeHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  composeHeaderBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#ffffff',
  },
  scrollContent: {
    padding: 16,
    gap: 14,
  },
  statsStrip: {
    flexDirection: 'row',
    gap: 8,
  },
  statBox: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    borderWidth: 1,
  },
  statNum: {
    fontSize: 18,
    fontWeight: '800',
  },
  statLabel: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 2,
    textAlign: 'center',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
  },
  filterPillsRow: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
  },
  filterPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: '#f4f4f5',
    borderWidth: 1,
    borderColor: '#e4e4e7',
  },
  filterPillActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  filterPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#71717a',
  },
  filterPillTextActive: {
    color: '#ffffff',
  },
  threadsContainer: {
    gap: 12,
  },
  emptyBox: {
    padding: 32,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 6,
  },
  emptySub: {
    fontSize: 12,
    textAlign: 'center',
    maxWidth: 280,
  },
  emptyComposeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 10,
  },
  emptyComposeBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#ffffff',
  },
  threadCard: {
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
  },
  threadCardTop: {
    gap: 8,
  },
  contractorHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  contractorAvatar: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  threadContractorName: {
    fontSize: 14,
    fontWeight: '700',
  },
  threadContractorEmail: {
    fontSize: 11,
  },
  priorityPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  priorityEmergency: {
    backgroundColor: '#dc2626',
  },
  priorityHigh: {
    backgroundColor: '#ea580c',
  },
  priorityStandard: {
    backgroundColor: '#0284c7',
  },
  priorityPillText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: 0.5,
  },
  threadSubject: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 19,
  },
  locationChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  locationChipText: {
    fontSize: 11,
    fontWeight: '500',
  },
  lastMessageSnippetBox: {
    borderRadius: 8,
    padding: 10,
    gap: 4,
  },
  snippetHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  snippetSenderName: {
    fontSize: 11,
    fontWeight: '700',
  },
  snippetTime: {
    fontSize: 10,
  },
  snippetBodyText: {
    fontSize: 12,
    lineHeight: 16,
  },
  constructionTelemetryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
  constructionTelemetryText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#10b981',
  },
  threadFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
    marginTop: 2,
  },
  statusIndicatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusIndicatorText: {
    fontSize: 11,
    fontWeight: '600',
  },
  threadNativeMailBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  threadNativeMailBtnText: {
    fontSize: 10,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  openThreadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  openThreadBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.primary,
  },

  // Modal Styles
  modalContainer: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  modalBackBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalHeaderTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  modalHeaderSub: {
    fontSize: 11,
  },
  mailClientHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  mailClientHeaderText: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  modalScrollContent: {
    padding: 16,
    gap: 14,
  },
  threadMetaBanner: {
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    gap: 6,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  metaLabel: {
    fontSize: 11,
  },
  metaVal: {
    fontSize: 11,
    fontWeight: '600',
  },
  markCompleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#10b981',
    paddingVertical: 8,
    borderRadius: 8,
    marginTop: 6,
  },
  markCompleteBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#ffffff',
  },
  sectionHeading: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginTop: 4,
    textAlign: 'center',
  },
  messageBubbleCard: {
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    gap: 8,
  },
  adminBubble: {
    marginLeft: 16,
  },
  contractorBubble: {
    marginRight: 16,
  },
  bubbleHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bubbleSenderAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleSenderName: {
    fontSize: 12,
    fontWeight: '700',
  },
  bubbleSenderEmail: {
    fontSize: 10,
  },
  bubbleTimestamp: {
    fontSize: 10,
  },
  bubbleSubject: {
    fontSize: 13,
    fontWeight: '700',
  },
  bubbleBodyText: {
    fontSize: 13,
    lineHeight: 18,
  },
  telemetryBox: {
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    gap: 8,
    marginTop: 6,
  },
  telemetryHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  telemetryTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#10b981',
  },
  progressPill: {
    backgroundColor: '#059669',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  progressPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#ffffff',
  },
  telemetryStatusLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  telemetryDetailsGrid: {
    flexDirection: 'row',
    gap: 10,
    flexWrap: 'wrap',
  },
  telemetryDetailItem: {
    flex: 1,
    minWidth: 120,
    gap: 2,
  },
  telemetryDetailLabel: {
    fontSize: 10,
    color: '#10b981',
    fontWeight: '600',
  },
  telemetryDetailVal: {
    fontSize: 11,
    fontWeight: '600',
  },

  // Action Panel
  replySectionCard: {
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    marginTop: 10,
  },
  modeToggleRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeToggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#f4f4f5',
    borderColor: '#e4e4e7',
  },
  modeToggleBtnActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  modeToggleBtnActiveGreen: {
    backgroundColor: '#10b981',
    borderColor: '#10b981',
  },
  modeToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#52525b',
  },
  modeToggleTextActive: {
    color: '#ffffff',
  },
  replyCardSub: {
    fontSize: 11,
    marginBottom: 10,
  },
  presetRowTitle: {
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 6,
  },
  statusPresetChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#f4f4f5',
    borderColor: '#e4e4e7',
  },
  statusPresetChipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  statusPresetChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#52525b',
  },
  statusPresetChipTextActive: {
    color: '#ffffff',
  },
  progressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 6,
    flexWrap: 'wrap',
    gap: 8,
  },
  pctBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#f4f4f5',
    borderWidth: 1,
    borderColor: '#e4e4e7',
  },
  pctBtnActive: {
    backgroundColor: theme.colors.tertiary,
    borderColor: theme.colors.tertiary,
  },
  pctBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#71717a',
  },
  pctBtnTextActive: {
    color: '#ffffff',
  },
  dualFieldRow: {
    flexDirection: 'row',
    gap: 10,
    marginVertical: 4,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 4,
  },
  smallInput: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 12,
  },
  replyTextInput: {
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    fontSize: 13,
    textAlignVertical: 'top',
    minHeight: 80,
    marginBottom: 12,
  },
  submitReplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#10b981',
    paddingVertical: 12,
    borderRadius: 10,
  },
  submitReplyBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#ffffff',
  },

  // Compose Modal Styles
  contractorChipsGrid: {
    gap: 6,
  },
  contractorSelectChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: '#f4f4f5',
    borderColor: '#e4e4e7',
  },
  contractorSelectChipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  contractorSelectIconBox: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  contractorSelectName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#09090b',
  },
  contractorSelectSub: {
    fontSize: 11,
    color: '#71717a',
  },
  complaintLinkChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#f4f4f5',
    borderColor: '#e4e4e7',
  },
  complaintLinkChipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  complaintLinkText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#52525b',
  },
  prioritySelectorRow: {
    flexDirection: 'row',
    gap: 8,
  },
  prioritySelectBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#f4f4f5',
    borderColor: '#e4e4e7',
  },
  priorityEmergencyBtnActive: {
    backgroundColor: '#dc2626',
    borderColor: '#dc2626',
  },
  priorityHighBtnActive: {
    backgroundColor: '#ea580c',
    borderColor: '#ea580c',
  },
  priorityStandardBtnActive: {
    backgroundColor: '#0284c7',
    borderColor: '#0284c7',
  },
  prioritySelectBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#52525b',
  },
  templateChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#f4f4f5',
    borderColor: '#e4e4e7',
  },
  templateChipText: {
    fontSize: 11,
    color: '#52525b',
  },
  subjectInput: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 13,
  },
  composeBodyInput: {
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 13,
    textAlignVertical: 'top',
    minHeight: 120,
    marginBottom: 16,
  },
  dispatchSubmitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: theme.colors.primary,
    paddingVertical: 13,
    borderRadius: 10,
  },
  dispatchSubmitBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
  },
});
