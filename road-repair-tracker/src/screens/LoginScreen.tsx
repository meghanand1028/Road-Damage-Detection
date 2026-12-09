import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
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
import {
  getProfileAvatarSource,
  isValidEmail,
  isValidIndianMobile,
  ProfileGender,
  UserRole,
  userSession,
} from '../services/userSession';

type AuthTab = 'signin' | 'signup';
type SignupMethod = 'mobile' | 'email';

export function LoginScreen({ navigation }: any) {
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();

  const [authTab, setAuthTab] = useState<AuthTab>('signin');
  const [signupMethod, setSignupMethod] = useState<SignupMethod>('mobile');
  const [selectedRole, setSelectedRole] = useState<UserRole>('user');

  // Sign In state
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginPasswordVisible, setLoginPasswordVisible] = useState(false);

  // Create Account state
  const [username, setUsername] = useState('');
  const [age, setAge] = useState('');
  const [address, setAddress] = useState('');
  const [mobileDigits, setMobileDigits] = useState('');
  const [email, setEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupPasswordVisible, setSignupPasswordVisible] = useState(false);
  const [gender, setGender] = useState<ProfileGender>('men');
  const [photoUri, setPhotoUri] = useState<string | undefined>(undefined);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const cardBg = isDark ? '#09090b' : '#ffffff';
  const cardBorder = isDark ? '#27272a' : '#e4e4e7';
  const inputBg = isDark ? '#18181b' : '#f4f4f5';
  const textPrimary = isDark ? '#ffffff' : '#09090b';
  const textSecondary = isDark ? '#a1a1aa' : '#52525b';
  const placeholderColor = isDark ? '#52525b' : '#a1a1aa';

  const switchTab = (tab: AuthTab) => {
    setAuthTab(tab);
    setErrorMessage(null);
  };

  const navigateByRole = (role: UserRole) => {
    navigation.reset({
      index: 0,
      routes: [{ name: role === 'admin' ? 'AdminTabs' : 'MainTabs' }],
    });
  };

  const handlePickProfilePhoto = async () => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Photo Access Needed',
          'Please allow photo library access to upload a profile picture.'
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        setPhotoUri(result.assets[0].uri);
      }
    } catch {
      Alert.alert('Photo Error', 'Unable to open photo library right now.');
    }
  };

  const handleSignIn = async () => {
    if (isSubmitting) return;
    setErrorMessage(null);

    if (!identifier.trim()) {
      setErrorMessage('Enter your username, email, or 10-digit mobile number.');
      return;
    }
    if (!loginPassword) {
      setErrorMessage('Enter your password.');
      return;
    }

    setIsSubmitting(true);
    try {
      const session = await userSession.signIn({
        identifier,
        password: loginPassword,
        role: selectedRole,
      });
      navigateByRole(session.role);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Sign in failed. Please check your credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateAccount = async () => {
    if (isSubmitting) return;
    setErrorMessage(null);

    const parsedAge = Number.parseInt(age.trim(), 10);
    if (!username.trim()) {
      setErrorMessage('Please enter a username.');
      return;
    }
    if (!Number.isFinite(parsedAge) || parsedAge < 13 || parsedAge > 120) {
      setErrorMessage('Please enter a valid age (13–120).');
      return;
    }
    if (!address.trim()) {
      setErrorMessage('Please enter your area or address.');
      return;
    }
    if (signupMethod === 'mobile' && !isValidIndianMobile(mobileDigits)) {
      setErrorMessage('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (signupMethod === 'email' && !isValidEmail(email)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }
    if (mobileDigits && !isValidIndianMobile(mobileDigits)) {
      setErrorMessage('Mobile number must be 10 valid digits.');
      return;
    }
    if (email.trim() && !isValidEmail(email)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }
    if (signupPassword.length < 6) {
      setErrorMessage('Password must be at least 6 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const session = await userSession.signUp({
        username,
        age: parsedAge,
        address,
        digits: mobileDigits || undefined,
        email: email.trim() || undefined,
        password: signupPassword,
        gender,
        photoUri,
        role: selectedRole,
      });
      navigateByRole(session.role);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to create account.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: isDark ? '#000000' : '#f8fafc' }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: insets.top + 20, paddingBottom: Math.max(insets.bottom + 24, 32) },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Brand Header */}
        <View style={styles.brandHeader}>
          <View style={[styles.logoBox, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <Image source={require('../../assets/logo.png')} style={styles.logoImage} />
          </View>
          <Text style={[styles.brandTitle, { color: textPrimary }]}>CivicRoad</Text>
          <Text style={[styles.brandSubtitle, { color: textSecondary }]}>
            Road Damage Detection & Repair Portal
          </Text>
        </View>

        {/* Auth Mode Switcher: Sign In / Create Account */}
        <View style={[styles.tabBar, { backgroundColor: isDark ? '#18181b' : '#e4e4e7' }]}>
          <TouchableOpacity
            style={[
              styles.tabItem,
              authTab === 'signin' && [styles.tabItemActive, { backgroundColor: cardBg }],
            ]}
            onPress={() => switchTab('signin')}
            activeOpacity={0.85}
          >
            <Text
              style={[
                styles.tabText,
                { color: authTab === 'signin' ? theme.colors.primary : textSecondary },
              ]}
            >
              Sign In
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.tabItem,
              authTab === 'signup' && [styles.tabItemActive, { backgroundColor: cardBg }],
            ]}
            onPress={() => switchTab('signup')}
            activeOpacity={0.85}
          >
            <Text
              style={[
                styles.tabText,
                { color: authTab === 'signup' ? theme.colors.primary : textSecondary },
              ]}
            >
              Create Account
            </Text>
          </TouchableOpacity>
        </View>

        {/* Role Selector: User / DPW Admin */}
        <View style={styles.roleSection}>
          <Text style={[styles.sectionLabel, { color: textSecondary }]}>
            {authTab === 'signin' ? 'SIGN IN AS' : 'ACCOUNT TYPE'}
          </Text>
          <View style={styles.roleGrid}>
            <TouchableOpacity
              style={[
                styles.roleCard,
                {
                  backgroundColor: cardBg,
                  borderColor: selectedRole === 'user' ? theme.colors.primary : cardBorder,
                },
                selectedRole === 'user' && styles.roleCardActive,
              ]}
              onPress={() => setSelectedRole('user')}
              activeOpacity={0.85}
            >
              <MaterialIcons
                name="person"
                size={20}
                color={selectedRole === 'user' ? theme.colors.primary : textSecondary}
              />
              <Text
                style={[
                  styles.roleTitle,
                  { color: selectedRole === 'user' ? theme.colors.primary : textPrimary },
                ]}
              >
                User
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.roleCard,
                {
                  backgroundColor: cardBg,
                  borderColor: selectedRole === 'admin' ? theme.colors.primary : cardBorder,
                },
                selectedRole === 'admin' && styles.roleCardActive,
              ]}
              onPress={() => setSelectedRole('admin')}
              activeOpacity={0.85}
            >
              <MaterialIcons
                name="admin-panel-settings"
                size={20}
                color={selectedRole === 'admin' ? theme.colors.primary : textSecondary}
              />
              <Text
                style={[
                  styles.roleTitle,
                  { color: selectedRole === 'admin' ? theme.colors.primary : textPrimary },
                ]}
              >
                DPW Admin
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {authTab === 'signin' ? (
          /* ─── SIGN IN FORM ──────────────────────────────────────────────────── */
          <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <Text style={[styles.fieldLabel, { color: textPrimary }]}>
              Username, Email, or Mobile Number
            </Text>
            <View style={[styles.inputWrapper, { backgroundColor: inputBg, borderColor: cardBorder }]}>
              <MaterialIcons name="person-outline" size={20} color={textSecondary} />
              <TextInput
                style={[styles.input, { color: textPrimary }]}
                placeholder="Username, email, or 10-digit mobile"
                placeholderTextColor={placeholderColor}
                value={identifier}
                onChangeText={(v) => {
                  setIdentifier(v);
                  if (errorMessage) setErrorMessage(null);
                }}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            <Text style={[styles.fieldLabel, { marginTop: 14, color: textPrimary }]}>Password</Text>
            <View style={[styles.inputWrapper, { backgroundColor: inputBg, borderColor: cardBorder }]}>
              <MaterialIcons name="lock-outline" size={20} color={textSecondary} />
              <TextInput
                style={[styles.input, { color: textPrimary }]}
                placeholder="Enter your password"
                placeholderTextColor={placeholderColor}
                value={loginPassword}
                onChangeText={(v) => {
                  setLoginPassword(v);
                  if (errorMessage) setErrorMessage(null);
                }}
                secureTextEntry={!loginPasswordVisible}
                autoCapitalize="none"
              />
              <TouchableOpacity onPress={() => setLoginPasswordVisible((v) => !v)}>
                <MaterialIcons
                  name={loginPasswordVisible ? 'visibility' : 'visibility-off'}
                  size={20}
                  color={textSecondary}
                />
              </TouchableOpacity>
            </View>

            {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}

            <TouchableOpacity
              style={[styles.primaryBtn, isSubmitting && { opacity: 0.7 }]}
              onPress={handleSignIn}
              disabled={isSubmitting}
              activeOpacity={0.85}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <>
                  <MaterialIcons name="login" size={20} color="#ffffff" />
                  <Text style={styles.primaryBtnText}>
                    {selectedRole === 'admin' ? 'Sign In as DPW Admin' : 'Sign In as User'}
                  </Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.switchLinkRow} onPress={() => switchTab('signup')}>
              <Text style={[styles.switchLinkMuted, { color: textSecondary }]}>
                New to CivicRoad?{' '}
              </Text>
              <Text style={styles.switchLinkAccent}>Create Account</Text>
            </TouchableOpacity>
          </View>
        ) : (
          /* ─── CREATE ACCOUNT FORM ───────────────────────────────────────────── */
          <View style={[styles.card, { backgroundColor: cardBg, borderColor: cardBorder }]}>
            <Text style={[styles.sectionLabel, { color: textSecondary, marginBottom: 8 }]}>
              REGISTER USING
            </Text>
            <View style={[styles.methodToggle, { backgroundColor: inputBg }]}>
              <TouchableOpacity
                style={[
                  styles.methodBtn,
                  signupMethod === 'mobile' && [styles.methodBtnActive, { backgroundColor: cardBg }],
                ]}
                onPress={() => {
                  setSignupMethod('mobile');
                  setErrorMessage(null);
                }}
              >
                <MaterialIcons
                  name="smartphone"
                  size={16}
                  color={signupMethod === 'mobile' ? theme.colors.primary : textSecondary}
                />
                <Text
                  style={[
                    styles.methodText,
                    { color: signupMethod === 'mobile' ? theme.colors.primary : textSecondary },
                  ]}
                >
                  Mobile Number
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.methodBtn,
                  signupMethod === 'email' && [styles.methodBtnActive, { backgroundColor: cardBg }],
                ]}
                onPress={() => {
                  setSignupMethod('email');
                  setErrorMessage(null);
                }}
              >
                <MaterialIcons
                  name="email"
                  size={16}
                  color={signupMethod === 'email' ? theme.colors.primary : textSecondary}
                />
                <Text
                  style={[
                    styles.methodText,
                    { color: signupMethod === 'email' ? theme.colors.primary : textSecondary },
                  ]}
                >
                  Email
                </Text>
              </TouchableOpacity>
            </View>

            {/* Profile Photo + Default Gender Avatar */}
            <View style={[styles.photoCard, { backgroundColor: inputBg, borderColor: cardBorder }]}>
              <TouchableOpacity style={styles.avatarPreviewWrap} onPress={handlePickProfilePhoto}>
                <Image
                  source={getProfileAvatarSource(gender, photoUri)}
                  style={styles.avatarPreview}
                />
                <View style={styles.cameraBadge}>
                  <MaterialIcons name="photo-camera" size={13} color="#ffffff" />
                </View>
              </TouchableOpacity>

              <View style={{ flex: 1, gap: 8 }}>
                <View style={styles.photoActionRow}>
                  <TouchableOpacity
                    style={[styles.addPhotoBtn, { borderColor: theme.colors.primary }]}
                    onPress={handlePickProfilePhoto}
                  >
                    <MaterialIcons name="add-a-photo" size={14} color={theme.colors.primary} />
                    <Text style={styles.addPhotoText}>
                      {photoUri ? 'Change Photo' : 'Add Photo'}
                    </Text>
                  </TouchableOpacity>
                  {photoUri ? (
                    <TouchableOpacity onPress={() => setPhotoUri(undefined)}>
                      <Text style={[styles.resetPhotoText, { color: textSecondary }]}>
                        Use Avatar
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                <View style={styles.genderRow}>
                  <TouchableOpacity
                    style={[
                      styles.genderPill,
                      {
                        backgroundColor: cardBg,
                        borderColor: gender === 'men' ? theme.colors.primary : cardBorder,
                      },
                    ]}
                    onPress={() => {
                      setGender('men');
                      setPhotoUri(undefined);
                    }}
                  >
                    <Image source={getProfileAvatarSource('men')} style={styles.genderMiniAvatar} />
                    <Text
                      style={[
                        styles.genderPillText,
                        { color: gender === 'men' ? theme.colors.primary : textSecondary },
                      ]}
                    >
                      Men
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.genderPill,
                      {
                        backgroundColor: cardBg,
                        borderColor: gender === 'women' ? theme.colors.primary : cardBorder,
                      },
                    ]}
                    onPress={() => {
                      setGender('women');
                      setPhotoUri(undefined);
                    }}
                  >
                    <Image
                      source={getProfileAvatarSource('women')}
                      style={styles.genderMiniAvatar}
                    />
                    <Text
                      style={[
                        styles.genderPillText,
                        { color: gender === 'women' ? theme.colors.primary : textSecondary },
                      ]}
                    >
                      Women
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {/* Username */}
            <Text style={[styles.fieldLabel, { color: textPrimary }]}>Username</Text>
            <View style={[styles.inputWrapper, { backgroundColor: inputBg, borderColor: cardBorder }]}>
              <MaterialIcons name="badge" size={19} color={textSecondary} />
              <TextInput
                style={[styles.input, { color: textPrimary }]}
                placeholder="e.g., rahul_patil"
                placeholderTextColor={placeholderColor}
                value={username}
                onChangeText={(v) => {
                  setUsername(v);
                  if (errorMessage) setErrorMessage(null);
                }}
                autoCapitalize="none"
              />
            </View>

            {/* Age & Area / Address */}
            <View style={styles.rowFields}>
              <View style={{ width: 96 }}>
                <Text style={[styles.fieldLabel, { marginTop: 12, color: textPrimary }]}>Age</Text>
                <View
                  style={[styles.inputWrapper, { backgroundColor: inputBg, borderColor: cardBorder }]}
                >
                  <TextInput
                    style={[styles.input, { color: textPrimary, textAlign: 'center' }]}
                    placeholder="25"
                    placeholderTextColor={placeholderColor}
                    value={age}
                    onChangeText={(v) => {
                      setAge(v.replace(/\D/g, '').slice(0, 3));
                      if (errorMessage) setErrorMessage(null);
                    }}
                    keyboardType="number-pad"
                    maxLength={3}
                  />
                </View>
              </View>

              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { marginTop: 12, color: textPrimary }]}>
                  Area / Address
                </Text>
                <View
                  style={[styles.inputWrapper, { backgroundColor: inputBg, borderColor: cardBorder }]}
                >
                  <MaterialIcons name="location-on" size={18} color={textSecondary} />
                  <TextInput
                    style={[styles.input, { color: textPrimary }]}
                    placeholder="Ward 8, Panchavati"
                    placeholderTextColor={placeholderColor}
                    value={address}
                    onChangeText={(v) => {
                      setAddress(v);
                      if (errorMessage) setErrorMessage(null);
                    }}
                  />
                </View>
              </View>
            </View>

            {/* Mobile No */}
            <Text style={[styles.fieldLabel, { marginTop: 12, color: textPrimary }]}>
              Mobile Number {signupMethod === 'mobile' ? '' : '(Optional)'}
            </Text>
            <View style={[styles.inputWrapper, { backgroundColor: inputBg, borderColor: cardBorder }]}>
              <Text style={[styles.prefixText, { color: textPrimary }]}>+91</Text>
              <View style={[styles.verticalDivider, { backgroundColor: cardBorder }]} />
              <TextInput
                style={[styles.input, { color: textPrimary }]}
                placeholder="0000000000"
                placeholderTextColor={placeholderColor}
                value={mobileDigits}
                onChangeText={(v) => {
                  setMobileDigits(v.replace(/\D/g, '').slice(0, 10));
                  if (errorMessage) setErrorMessage(null);
                }}
                keyboardType="number-pad"
                maxLength={10}
              />
              <MaterialIcons name="smartphone" size={19} color={textSecondary} />
            </View>

            {/* Email */}
            <Text style={[styles.fieldLabel, { marginTop: 12, color: textPrimary }]}>
              Email Address {signupMethod === 'email' ? '' : '(Optional)'}
            </Text>
            <View style={[styles.inputWrapper, { backgroundColor: inputBg, borderColor: cardBorder }]}>
              <MaterialIcons name="mail-outline" size={19} color={textSecondary} />
              <TextInput
                style={[styles.input, { color: textPrimary }]}
                placeholder="name@example.com"
                placeholderTextColor={placeholderColor}
                value={email}
                onChangeText={(v) => {
                  setEmail(v);
                  if (errorMessage) setErrorMessage(null);
                }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            {/* Password */}
            <Text style={[styles.fieldLabel, { marginTop: 12, color: textPrimary }]}>Password</Text>
            <View style={[styles.inputWrapper, { backgroundColor: inputBg, borderColor: cardBorder }]}>
              <MaterialIcons name="lock-outline" size={19} color={textSecondary} />
              <TextInput
                style={[styles.input, { color: textPrimary }]}
                placeholder="Minimum 6 characters"
                placeholderTextColor={placeholderColor}
                value={signupPassword}
                onChangeText={(v) => {
                  setSignupPassword(v);
                  if (errorMessage) setErrorMessage(null);
                }}
                secureTextEntry={!signupPasswordVisible}
                autoCapitalize="none"
              />
              <TouchableOpacity onPress={() => setSignupPasswordVisible((v) => !v)}>
                <MaterialIcons
                  name={signupPasswordVisible ? 'visibility' : 'visibility-off'}
                  size={20}
                  color={textSecondary}
                />
              </TouchableOpacity>
            </View>

            {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}

            <TouchableOpacity
              style={[styles.primaryBtn, isSubmitting && { opacity: 0.7 }]}
              onPress={handleCreateAccount}
              disabled={isSubmitting}
              activeOpacity={0.85}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <>
                  <MaterialIcons name="how-to-reg" size={20} color="#ffffff" />
                  <Text style={styles.primaryBtnText}>Create Account</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.switchLinkRow} onPress={() => switchTab('signin')}>
              <Text style={[styles.switchLinkMuted, { color: textSecondary }]}>
                Already have an account?{' '}
              </Text>
              <Text style={styles.switchLinkAccent}>Sign In</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: theme.spacing.gutter,
  },
  brandHeader: {
    alignItems: 'center',
    marginBottom: 20,
  },
  logoBox: {
    width: 68,
    height: 68,
    borderRadius: 18,
    borderWidth: 1,
    padding: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  logoImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'contain',
  },
  brandTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 24,
    fontWeight: '800',
  },
  brandSubtitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    marginTop: 2,
  },
  tabBar: {
    flexDirection: 'row',
    borderRadius: 14,
    padding: 4,
    marginBottom: 16,
  },
  tabItem: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  tabItemActive: {
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 1,
  },
  tabText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
    fontWeight: '700',
  },
  roleSection: {
    marginBottom: 16,
  },
  sectionLabel: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  roleGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  roleCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  roleCardActive: {
    backgroundColor: theme.colors.primary + '12',
  },
  roleTitle: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
    fontWeight: '700',
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  methodToggle: {
    flexDirection: 'row',
    borderRadius: 12,
    padding: 4,
    marginBottom: 14,
  },
  methodBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: 9,
  },
  methodBtnActive: {
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  methodText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '700',
  },
  photoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 14,
  },
  avatarPreviewWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    position: 'relative',
  },
  avatarPreview: {
    width: 60,
    height: 60,
    borderRadius: 30,
  },
  cameraBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#ffffff',
  },
  photoActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  addPhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  addPhotoText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.primary,
  },
  resetPhotoText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 11,
    fontWeight: '600',
  },
  genderRow: {
    flexDirection: 'row',
    gap: 8,
  },
  genderPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  genderMiniAvatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
  },
  genderPillText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    fontWeight: '600',
  },
  fieldLabel: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
  },
  rowFields: {
    flexDirection: 'row',
    gap: 10,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    gap: 8,
  },
  prefixText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
    fontWeight: '700',
  },
  verticalDivider: {
    width: 1,
    height: 18,
  },
  input: {
    flex: 1,
    fontFamily: theme.typography.fontFamily,
    fontSize: 14,
  },
  errorText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 12,
    color: theme.colors.error,
    marginTop: 10,
  },
  primaryBtn: {
    height: 48,
    backgroundColor: theme.colors.primary,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 18,
  },
  primaryBtnText: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 15,
    fontWeight: '700',
    color: '#ffffff',
  },
  switchLinkRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 14,
  },
  switchLinkMuted: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
  },
  switchLinkAccent: {
    fontFamily: theme.typography.fontFamily,
    fontSize: 13,
    fontWeight: '700',
    color: theme.colors.primary,
  },
});
