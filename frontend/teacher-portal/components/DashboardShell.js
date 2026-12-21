import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import CourseCard from './CourseCard';
import NoticeBoard from './NoticeBoard';
import StatCard from './StatCard';
import {
  BRONZE_COLORS,
  DRAWER_WIDTH,
  HEADER_HEIGHT,
  WIDE_BREAKPOINT,
} from './dashboardTheme';
import { brand, brandImages } from '../constants/brand';

export default function DashboardShell({
  userLabel,
  greeting,
  subGreeting,
  stats = [],
  courses = [],
  announcements = [],
  sectionTitle,
  primaryAction,
  renderSidebar,
  onSelectCourse,
  onSignOut,
  refreshing = false,
  onRefresh,
}) {
  const { width } = useWindowDimensions();
  const isWide = width >= WIDE_BREAKPOINT;

  const [sidebarVisible, setSidebarVisible] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);

  const translateX = useRef(new Animated.Value(-DRAWER_WIDTH)).current;
  const backdrop = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (isWide) {
      setMenuOpen(false);
      return;
    }
    Animated.parallel([
      Animated.timing(translateX, {
        toValue: menuOpen ? 0 : -DRAWER_WIDTH,
        duration: 250,
        easing: Easing.bezier(0.4, 0, 0.2, 1),
        useNativeDriver: true,
      }),
      Animated.timing(backdrop, {
        toValue: menuOpen ? 1 : 0,
        duration: 250,
        easing: Easing.bezier(0.4, 0, 0.2, 1),
        useNativeDriver: true,
      }),
    ]).start();
  }, [menuOpen, isWide, translateX, backdrop]);

  const closeDrawer = () => setMenuOpen(false);
  const handleCoursePress = (course) => {
    closeDrawer();
    onSelectCourse?.(course);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Pressable
            onPress={() => (isWide ? setSidebarVisible((v) => !v) : setMenuOpen(true))}
            style={styles.menuButton}
            hitSlop={12}
          >
            <Ionicons
              name={isWide && sidebarVisible ? 'close' : 'menu'}
              size={isWide ? 28 : 32}
              color={BRONZE_COLORS.bronzeAccent}
            />
          </Pressable>
      

          {isWide && (
            <>
              <Image source={brandImages.logo} style={styles.logo} resizeMode="contain" />
              <Text style={styles.title}>{brand.name}</Text>
            </>
          )}
        </View>

        <View style={styles.headerRight}>
          <View style={styles.badge}>
            <View style={styles.onlineDot} />
            <Text style={styles.badgeText}>{userLabel}</Text>
          </View>
          <Pressable onPress={onSignOut} style={styles.logoutButton} accessibilityLabel="Sign out">
            <Ionicons name="log-out-outline" size={26} color={BRONZE_COLORS.surfaceWhite} />
          </Pressable>
        </View>
      </View>

      <View style={styles.mainLayout}>
        {isWide && sidebarVisible && (
          <View style={styles.desktopNavWrapper}>
            {renderSidebar({
              courses,
              onNavigate: handleCoursePress,
              onSignOut,
              onClose: () => setSidebarVisible(false),
            })}
          </View>
        )}

        <ScrollView
          contentContainerStyle={styles.scrollCanvas}
          showsVerticalScrollIndicator={false}
          refreshControl={
            onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined
          }
        >
          <View style={styles.banner}>
            <Text style={styles.greeting}>{greeting}</Text>
            <Text style={styles.subGreeting}>{subGreeting}</Text>
          </View>

          <View style={styles.metricsGrid}>
            {stats.map((s) => (
              <StatCard key={s.label} icon={s.icon} value={s.value} label={s.label} />
            ))}
          </View>

          <View style={styles.contentSplit}>
            <View style={styles.coursesSection}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionIndicator} />
                <Text style={styles.sectionTitle}>{sectionTitle}</Text>
              </View>

              {primaryAction && (
                <Pressable style={styles.primaryActionButton} onPress={primaryAction.onPress}>
                  <Ionicons name={primaryAction.icon ?? 'add-circle-outline'} size={20} color="#FFFFFF" />
                  <Text style={styles.primaryActionText}>{primaryAction.label}</Text>
                </Pressable>
                
              )}


              <View style={styles.cardGrid}>
                {courses.map((course) => (
                  <CourseCard
                    key={course.id}
                    course={course}
                    onViewDetails={() => handleCoursePress(course)}
                  />
                ))}
              </View>
            </View>

            <View style={styles.sideSection}>
              <NoticeBoard announcements={announcements} />
            </View>
          </View>
        </ScrollView>
      </View>

      {!isWide && (
        <View style={StyleSheet.absoluteFill} pointerEvents={menuOpen ? 'auto' : 'none'}>
          <Animated.View style={[styles.backdrop, { opacity: backdrop }]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={closeDrawer} />
          </Animated.View>

          <Animated.View style={[styles.drawer, { transform: [{ translateX }] }]}>
            {renderSidebar({
              courses,
              onNavigate: handleCoursePress,
              onSignOut,
              onClose: closeDrawer,
            })}
          </Animated.View>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: BRONZE_COLORS.bronzeAccent },
  mainLayout: { flex: 1, flexDirection: 'row', backgroundColor: BRONZE_COLORS.bgCanvas },
  desktopNavWrapper: {
    width: DRAWER_WIDTH,
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    borderRightWidth: 1,
    borderRightColor: BRONZE_COLORS.borderLight,
  },
  header: {
    height: HEADER_HEIGHT,
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    borderBottomWidth: 4,
    borderBottomColor: BRONZE_COLORS.bronzeAccent,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  menuButton: { padding: 4, justifyContent: 'center', alignItems: 'center' },
  logo: { width: 56, height: 56, borderRadius: 10 },
  title: { fontSize: 24, fontWeight: '700', color: BRONZE_COLORS.textDark, letterSpacing: 0.3 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 20 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: BRONZE_COLORS.badgeTint,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 24,
    gap: 10,
  },
  onlineDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: BRONZE_COLORS.online },
  badgeText: { color: BRONZE_COLORS.textDark, fontSize: 16, fontWeight: '600' },
  logoutButton: { padding: 8, backgroundColor: BRONZE_COLORS.danger, borderRadius: 8 },
  scrollCanvas: { padding: 32, maxWidth: 1600, width: '100%', alignSelf: 'center' },
  banner: {
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    borderRadius: 14,
    padding: 32,
    borderLeftWidth: 8,
    borderLeftColor: BRONZE_COLORS.bronzeAccent,
    marginBottom: 32,
    borderWidth: 1,
    borderColor: BRONZE_COLORS.borderLight,
  },
  greeting: { fontSize: 32, fontWeight: '800', color: BRONZE_COLORS.textDark },
  subGreeting: { fontSize: 18, color: BRONZE_COLORS.textMuted, marginTop: 8, lineHeight: 26 },
  metricsGrid: { flexDirection: 'row', gap: 24, flexWrap: 'wrap', marginBottom: 36 },
  contentSplit: { flexDirection: 'row', gap: 32, flexWrap: 'wrap' },
  coursesSection: { flex: 4, minWidth: 300 },
  sideSection: { flex: 1.5, minWidth: 280, gap: 32 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 20 },
  sectionIndicator: { width: 6, height: 28, backgroundColor: BRONZE_COLORS.bronzeBright, borderRadius: 3 },
  sectionTitle: { fontSize: 22, fontWeight: '700', color: BRONZE_COLORS.textDark },
  primaryActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    backgroundColor: BRONZE_COLORS.bronzeBright,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    marginBottom: 20,
  },
  primaryActionText: { color: BRONZE_COLORS.surfaceWhite, fontWeight: '700', fontSize: 15 },
  cardGrid: { gap: 20 },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(120, 53, 15, 0.4)' },
  drawer: {
    position: 'absolute',
    top: HEADER_HEIGHT,
    bottom: 0,
    left: 0,
    width: DRAWER_WIDTH,
    backgroundColor: BRONZE_COLORS.surfaceWhite,
  },
});