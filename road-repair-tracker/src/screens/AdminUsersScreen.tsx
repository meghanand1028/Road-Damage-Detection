import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { theme } from '../../theme';
import { useTheme } from '../context/ThemeContext';
import {
  getProfileAvatarSource,
  RegisteredUserSummary,
  userSession,
} from '../services/userSession';

type AccountFilter = 'all' | 'signed_in' | 'user' | 'admin';

function formatPresenceTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminUsersScreen({ navigation }: any) {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();
  const [accounts, setAccounts] = useState<RegisteredUserSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<AccountFilter>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadAccounts = useCallback(async () => {
    try {
      const list = await userSession.fetchUsersForAdmin();
      setAccounts(list);
    } catch {
      setAccounts([]);
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAccounts();
    const unsubscribe = userSession.subscribeAccountsForAdmin((liveList) => {
      if (liveList.length > 0) {
        setAccounts(liveList);
        setIsLoading(false);
      }
    });
    return unsubscribe;
  }, [loadAccounts]);

  const signedInCount = accounts.filter((u) => u.isSignedIn).length;
  const userPanelCount = accounts.filter((u) => u.role === 'user').length;
  const adminPanelCount = accounts.filter((u) => u.role === 'admin').length;

  const filtered = accounts.filter((u) => {
    if (activeFilter === 'signed_in' && !u.isSignedIn) return false;
    if (activeFilter === 'user' && u.role !== 'user') return false;
    if (activeFilter === 'admin' && u.role !== 'admin') return false;

    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      u.username.toLowerCase().includes(q) ||
      (u.address || '').toLowerCase().includes(q) ||
      (u.phone || '').toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
  });

  const cardBg = isDark ? '#09090b' : '#ffffff';
  const cardBorder = isDark ? '#27272a' : '#e4e4e7';
  const textPrimary = isDark ? '#ffffff' : '#09090b';
  const textSecondary = isDark ? '#a1a1aa' : '#52525b';

  return (
    <View style={[styles.container, { paddingTop: insets.top, backgroundColor: isDark ? '#000000' : '#f8fafc' }]}>
      {/* Header */}
      <View style={[styles.header, { backgroundColor: isDark ? '#000000' : '#ffffff', borderBottomColor: cardBorder }]}>
        <TouchableOpacity
          style={[styles.backBtn, { backgroundColor: isDark ? '#18181b' : '#f4f4f5' }]}
          onPress={() => navigation.goBack()}
        >
          <MaterialIcons name="arrow-back" size={22} color={textPrimary} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: textPrimary }]} numberOfLines={1}>
            Active Panels & Accounts
          </Text>
          <Text style={[styles.headerSub, { color: textSecondary }]} numberOfLines={1}>
            Live User Panel & DPW Admin Panel directory
          </Text>
        </View>
        <View style={styles.readOnlyBadge}>
          <MaterialIcons name="visibility" size={13} color={theme.colors.primary} />
          <Text style={styles.readOnlyText}>READ ONLY</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadAccounts();
            }}
          />
        }
      >
        {/* Summary Strip */}
        <View style={styles.summaryRow}>
          <View style={[styles.summaryTile, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <Text style={[styles.summaryNum, { color: '#16a34a' }]}>{signedInCount}</Text>
            <Text style={[styles.summaryLbl, { color: textSecondary }]}>Signed In</Text>
          </View>
          <View style={[styles.summaryTile, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <Text style={[styles.summaryNum, { color: theme.colors.primary }]}>{adminPanelCount}</Text>
            <Text style={[styles.summaryLbl, { color: textSecondary }]}>Admin Panel</Text>
          </View>
          <View style={[styles.summaryTile, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <Text style={[styles.summaryNum, { color: textPrimary }]}>{userPanelCount}</Text>
            <Text style={[styles.summaryLbl, { color: textSecondary }]}>User Panel</Text>
          </View>
        </View>

        {/* Read-only constraint notice */}
        <View style={[styles.noticeCard, { backgroundColor: isDark ? '#18181b' : '#eff6ff', borderColor: isDark ? '#27272a' : '#bfdbfe' }]}>
          <MaterialIcons name="lock-outline" size={18} color={theme.colors.primary} />
          <Text style={[styles.noticeText, { color: isDark ? '#d4d4d8' : '#1e3a8a' }]}>
            Synced in real time with Firebase Firestore. Shows who is signed into the User Panel and Admin Panel in read-only mode.
          </Text>
        </View>

        {/* Filter Chips */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
          {(
            [
              { id: 'all', label: `All (${accounts.length})` },
              { id: 'signed_in', label: `Signed In (${signedInCount})` },
              { id: 'user', label: `User Panel (${userPanelCount})` },
              { id: 'admin', label: `Admin Panel (${adminPanelCount})` },
            ] as { id: AccountFilter; label: string }[]
          ).map((f) => {
            const active = activeFilter === f.id;
            return (
              <TouchableOpacity
                key={f.id}
                style={[
                  styles.filterChip,
                  active && styles.filterChipActive,
                  !active && { backgroundColor: cardBg, borderColor: cardBorder },
                ]}
                onPress={() => setActiveFilter(f.id)}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    active && styles.filterChipTextActive,
                    !active && { color: textSecondary },
                  ]}
                >
                  {f.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Search */}
        <View style={[styles.searchBox, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          <MaterialIcons name="search" size={20} color={textSecondary} />
          <TextInput
            style={[styles.searchInput, { color: textPrimary }]}
            placeholder="Search username, area, phone, email, role..."
            placeholderTextColor={isDark ? '#71717a' : '#9ca3af'}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
        </View>

        {isLoading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={theme.colors.primary} />
          </View>
        ) : filtered.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <MaterialIcons name="group" size={36} color={textSecondary} />
            <Text style={[styles.emptyTitle, { color: textPrimary }]}>No Accounts Found</Text>
            <Text style={[styles.emptySub, { color: textSecondary }]}>
              Accounts signed into the Citizen User Panel or DPW Admin Panel will appear here in read-only mode.
            </Text>
          </View>
        ) : (
          filtered.map((account) => {
            const isAdmin = account.role === 'admin';
            const isOnline = Boolean(account.isSignedIn);
            const activeTime = formatPresenceTime(account.lastSignedInAt || account.lastActiveAt);

            return (
              <View
                key={account.uid}
                style={[styles.userCard, { backgroundColor: cardBg, borderColor: cardBorder }]}
              >
                <View style={styles.userTopRow}>
                  <Image
                    source={getProfileAvatarSource(account.gender, account.photoUri)}
                    style={styles.avatar}
                  />
                  <View style={{ flex: 1 }}>
                    <View style={styles.userNameRow}>
                      <Text style={[styles.userName, { color: textPrimary }]} numberOfLines={1}>
                        {account.username}
                      </Text>
                      <View
                        style={[
                          styles.userRoleChip,
                          isAdmin && styles.adminRoleChip,
                        ]}
                      >
                        <Text
                          style={[
                            styles.userRoleChipText,
                            isAdmin && styles.adminRoleChipText,
                          ]}
                        >
                          {isAdmin ? 'ADMIN PANEL' : 'USER PANEL'}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.presenceRow}>
                      <View
                        style={[
                          styles.presenceDot,
                          { backgroundColor: isOnline ? '#16a34a' : '#71717a' },
                        ]}
                      />
                      <Text
                        style={[
                          styles.presenceText,
                          { color: isOnline ? '#16a34a' : textSecondary },
                        ]}
                      >
                        {isOnline ? 'Signed In' : 'Signed Out'}
                        {activeTime ? ` • ${activeTime}` : ''}
                      </Text>
                    </View>

                    {account.age ? (
                      <Text style={[styles.userMeta, { color: textSecondary }]}>
                        Age: {account.age}
                      </Text>
                    ) : null}
                  </View>
                </View>

                {(account.address || account.phone || account.email) ? (
                  <View style={[styles.infoGrid, { borderTopColor: cardBorder }]}>
                    {account.address ? (
                      <View style={styles.infoRow}>
                        <MaterialIcons name="location-on" size={16} color={theme.colors.primary} />
                        <Text style={[styles.infoText, { color: textPrimary }]}>{account.address}</Text>
                      </View>
                    ) : null}
                    {account.phone ? (
                      <View style={styles.infoRow}>
                        <MaterialIcons name="smartphone" size={16} color={textSecondary} />
                        <Text style={[styles.infoText, { color: textSecondary }]}>{account.phone}</Text>
                      </View>
                    ) : null}
                    {account.email ? (
                      <View style={styles.infoRow}>
                        <MaterialIcons name="mail-outline" size={16} color={textSecondary} />
                        <Text style={[styles.infoText, { color: textSecondary }]}>{account.email}</Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: theme.spacing.gutter,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 16,
    fontWeight: '700',
  },
  headerSub: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    marginTop: 1,
  },
  readOnlyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: theme.colors.primary + '15',
  },
  readOnlyText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '700',
    color: theme.colors.primary,
  },
  scrollContent: {
    padding: theme.spacing.gutter,
    gap: 12,
    paddingBottom: 40,
  },
  summaryRow: {
    flexDirection: 'row',
    gap: 8,
  },
  summaryTile: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  summaryNum: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 18,
    fontWeight: '800',
  },
  summaryLbl: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  noticeText: {
    flex: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    lineHeight: 17,
  },
  filterRow: {
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
  },
  filterChipActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  filterChipText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: '#ffffff',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 46,
  },
  searchInput: {
    flex: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
  },
  centerBox: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 15,
    fontWeight: '700',
  },
  emptySub: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    textAlign: 'center',
  },
  userCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  userTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#e2e8f0',
  },
  userNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  userName: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  userRoleChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#16a34a1a',
  },
  userRoleChipText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '700',
    color: '#16a34a',
  },
  adminRoleChip: {
    backgroundColor: theme.colors.primary + '1f',
  },
  adminRoleChipText: {
    color: theme.colors.primary,
  },
  presenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  presenceDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  presenceText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '600',
  },
  userMeta: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    marginTop: 2,
  },
  infoGrid: {
    borderTopWidth: 1,
    paddingTop: 10,
    gap: 6,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  infoText: {
    flex: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
  },
});
