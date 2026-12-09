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

export function AdminUsersScreen({ navigation }: any) {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();
  const [users, setUsers] = useState<RegisteredUserSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadUsers = useCallback(async () => {
    try {
      const list = await userSession.fetchUsersForAdmin();
      setUsers(list);
    } catch {
      setUsers([]);
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const filtered = users.filter((u) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      u.username.toLowerCase().includes(q) ||
      (u.address || '').toLowerCase().includes(q) ||
      (u.phone || '').toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q)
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
          <Text style={[styles.headerTitle, { color: textPrimary }]}>User Accounts Directory</Text>
          <Text style={[styles.headerSub, { color: textSecondary }]}>
            Read-only citizen account overview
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
              loadUsers();
            }}
          />
        }
      >
        {/* Read-only constraint notice */}
        <View style={[styles.noticeCard, { backgroundColor: isDark ? '#18181b' : '#eff6ff', borderColor: isDark ? '#27272a' : '#bfdbfe' }]}>
          <MaterialIcons name="lock-outline" size={18} color={theme.colors.primary} />
          <Text style={[styles.noticeText, { color: isDark ? '#d4d4d8' : '#1e3a8a' }]}>
            Admins can inspect registered user account information for verification, but cannot edit or modify user profiles.
          </Text>
        </View>

        {/* Search */}
        <View style={[styles.searchBox, { backgroundColor: cardBg, borderColor: cardBorder }]}>
          <MaterialIcons name="search" size={20} color={textSecondary} />
          <TextInput
            style={[styles.searchInput, { color: textPrimary }]}
            placeholder="Search by username, area, phone, or email..."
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
            <Text style={[styles.emptyTitle, { color: textPrimary }]}>No Registered Users Found</Text>
            <Text style={[styles.emptySub, { color: textSecondary }]}>
              New user accounts created from the Sign Up screen will appear here in read-only mode.
            </Text>
          </View>
        ) : (
          filtered.map((user) => (
            <View
              key={user.uid}
              style={[styles.userCard, { backgroundColor: cardBg, borderColor: cardBorder }]}
            >
              <View style={styles.userTopRow}>
                <Image
                  source={getProfileAvatarSource(user.gender, user.photoUri)}
                  style={styles.avatar}
                />
                <View style={{ flex: 1 }}>
                  <View style={styles.userNameRow}>
                    <Text style={[styles.userName, { color: textPrimary }]}>{user.username}</Text>
                    <View style={styles.userRoleChip}>
                      <Text style={styles.userRoleChipText}>USER</Text>
                    </View>
                  </View>
                  {user.age ? (
                    <Text style={[styles.userMeta, { color: textSecondary }]}>Age: {user.age}</Text>
                  ) : null}
                </View>
              </View>

              <View style={[styles.infoGrid, { borderTopColor: cardBorder }]}>
                {user.address ? (
                  <View style={styles.infoRow}>
                    <MaterialIcons name="location-on" size={16} color={theme.colors.primary} />
                    <Text style={[styles.infoText, { color: textPrimary }]}>{user.address}</Text>
                  </View>
                ) : null}
                {user.phone ? (
                  <View style={styles.infoRow}>
                    <MaterialIcons name="smartphone" size={16} color={textSecondary} />
                    <Text style={[styles.infoText, { color: textSecondary }]}>{user.phone}</Text>
                  </View>
                ) : null}
                {user.email ? (
                  <View style={styles.infoRow}>
                    <MaterialIcons name="mail-outline" size={16} color={textSecondary} />
                    <Text style={[styles.infoText, { color: textSecondary }]}>{user.email}</Text>
                  </View>
                ) : null}
              </View>
            </View>
          ))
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
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    paddingVertical: 8,
  },
  centerBox: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  emptyCard: {
    alignItems: 'center',
    padding: 28,
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
  },
  emptyTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 15,
    fontWeight: '700',
  },
  emptySub: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    textAlign: 'center',
  },
  userCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  userTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  userNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  userName: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 15,
    fontWeight: '700',
  },
  userRoleChip: {
    backgroundColor: '#e0f2fe',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  userRoleChipText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 10,
    fontWeight: '700',
    color: '#0369a1',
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
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    flex: 1,
  },
});
