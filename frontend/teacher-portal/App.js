import { useEffect, useState, useCallback, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import api, { setOnAuthFailure } from './api'; // adjust path if api.js lives elsewhere

import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { View, Text, Pressable, StyleSheet } from 'react-native';

/* Screens */
import LoginScreen from './screens/LoginScreen';
import SignupScreen from './screens/SignupScreen';
import DashboardScreen from './screens/DashboardScreen';
import LoadingScreen from './screens/LoadingScreen';
import StudentView from './screens/StudentView';
import StudentViewScreen from './screens/StudentRoster';
import CreateClassAccountsScreen from './screens/CreateClassAccountsScreen.js';
import TeacherConferenceAvailability from './screens/TeacherConferenceAvailability.js';


import { AuthContext } from './context/AuthContext';
import { colors, spacing, fonts, radii } from './constants/theme';

/* Admin Screens */
import AdminDashboardScreen from './admin-portal/AdminDashboardScreen';
import ManageCourses from './admin-portal/ManageCourses';
import CourseView from './admin-portal/CourseView';
import EditClass from './admin-portal/EditClass';
import AdminStudentRoster from './admin-portal/AdminStudentRoster';
import ManageUsers from './admin-portal/ManageUsers';
import AddUser from './admin-portal/AddUser';
import BulkLoader from './admin-portal/BulkLoader';
import BulkAddUsers from './admin-portal/BulkAddUsers';

/* Parent Portal Screens */
import ParentDashboard from './parent-portal/ParentDashboard';
import ParentAssignments from './parent-portal/ParentAssignments';
import ParentMemorizationTimeline from './parent-portal/ParentMemorizationTimeline';
import ParentNotificationSettings from './parent-portal/ParentNotificationSettings';

const Stack = createNativeStackNavigator();

/* ---------------- AUTH STACK ---------------- */
function AuthStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Login" component={LoginScreen} />
      <Stack.Screen name="Signup" component={SignupScreen} />
    </Stack.Navigator>
  );
}

/* ---------------- SMALL INLINE ERROR VIEW ---------------- */
function AppLoadError({ message, onRetry }) {
  return (
    <View style={styles.errorContainer}>
      <Text style={styles.errorTitle}>Something went wrong</Text>
      <Text style={styles.errorBody}>{message}</Text>
      <Pressable style={styles.retryBtn} onPress={onRetry}>
        <Text style={styles.retryBtnText}>Try again</Text>
      </Pressable>
    </View>
  );
}

/* ---------------- UNIFIED APP STACK ---------------- */
function AppStack({ user, userError, onRetryUser }) {
  console.log('Rendering AppStack with user:', user);

  if (userError) {
    return <AppLoadError message={userError} onRetry={onRetryUser} />;
  }

  let initialRouteName = null;
  if (user.role_id === 0) {
    initialRouteName = 'Dashboard';
  } else if (user.role_id === 1) {
    initialRouteName = 'AdminDashboard';
  } else if (user.role_id === 3) {
    initialRouteName = 'ParentDashboard';
  }

  if (!initialRouteName) {
    return (
      <AppLoadError
        message={`No screen configured for role "${user.role_id}".`}
        onRetry={onRetryUser}
      />
    );
  }

  return (
    <Stack.Navigator
      initialRouteName={initialRouteName}
      screenOptions={{ headerShown: false }}
    >
      {/* Shared / Teacher Screens */}
      <Stack.Screen name="Dashboard" component={DashboardScreen} />
      <Stack.Screen name="StudentView" component={StudentView} />
      <Stack.Screen name="StudentRoster" component={StudentViewScreen} />
      <Stack.Screen name="CreateClassAccounts" component={CreateClassAccountsScreen} />
      <Stack.Screen name="TeacherConferenceAvailability" component={TeacherConferenceAvailability} />
      
      {/* Admin Screens */}
      <Stack.Screen name="AdminDashboard" component={AdminDashboardScreen} />
      <Stack.Screen name="ManageCourses" component={ManageCourses} />
      <Stack.Screen name="CourseView" component={CourseView} />
      <Stack.Screen name="EditClass" component={EditClass} />
      <Stack.Screen name="AdminStudentRoster" component={AdminStudentRoster} />
      <Stack.Screen name="ManageUsers" component={ManageUsers} />
      <Stack.Screen name="AddUser" component={AddUser} />
      <Stack.Screen name="BulkLoader" component={BulkLoader} />
      <Stack.Screen name="BulkAddUsers" component={BulkAddUsers} />

      {/* Parent Portal Screens */}
      <Stack.Screen name="ParentDashboard" component={ParentDashboard} />
      <Stack.Screen name="ParentAssignments" component={ParentAssignments} />
      <Stack.Screen name="ParentMemorizationTimeline" component={ParentMemorizationTimeline} />
      <Stack.Screen name="ParentNotificationSettings" component={ParentNotificationSettings} />
    </Stack.Navigator>
  );
}

/* ---------------- ROOT APP ---------------- */
export default function App() {
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [user, setUser] = useState(null);
  const [userError, setUserError] = useState(null);

  useEffect(() => {
    setOnAuthFailure(() => {
      setAuthenticated(false);
      setUser(null);
    });
  }, []);

  const hasCheckedRememberOnBoot = useRef(false);

  const checkAuth = useCallback(async () => {
    console.log('Checking authentication...');
    setLoading(true);
    setUserError(null);

    try {
      if (!hasCheckedRememberOnBoot.current) {
        hasCheckedRememberOnBoot.current = true;

        const remembered = await AsyncStorage.getItem('rememberMe');
        if (remembered !== 'true') {
          await AsyncStorage.multiRemove(['authToken', 'refreshToken']);
        }
      }

      const token = await AsyncStorage.getItem('authToken');
      console.log('TOKEN FROM STORAGE:', token);
      const isAuthed = !!token;
      setAuthenticated(isAuthed);

      if (isAuthed) {
        try {
          const response = await api.get('/current_user/');
          console.log('Fetched current user:', response.data);
          setUser(response.data);
        } catch (userErr) {
          console.error(
            'Failed to fetch current user:',
            userErr?.response?.status,
            userErr?.response?.data
          );

          if (userErr?.response?.status === 401) {
            await AsyncStorage.multiRemove(['authToken', 'refreshToken']);
            setAuthenticated(false);
            setUser(null);
            setUserError(null);
          } else {
            setUser(null);
            setUserError(
              userErr?.response?.data?.error ||
                userErr?.response?.data?.message ||
                'Could not load your account. Please try again.'
            );
          }
        }
      } else {
        console.log('No token found, user is not authenticated.');
        setUser(null);
      }
    } catch (err) {
      console.error('Auth check failed:', err);
      setAuthenticated(false);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [authenticated, checkAuth]);

  return (
    <AuthContext.Provider value={{ authenticated, setAuthenticated, user, setUser, loading }}>
      <SafeAreaProvider>
        <NavigationContainer>
          <StatusBar style="light" />
          {loading ? (
            <LoadingScreen label="Fetching login…" />
          ) : authenticated ? (
            user === null ? (
              <LoadingScreen label="Signing you in..." />
            ) : (
              <AppStack
                user={user}
                userError={userError}
                onRetryUser={checkAuth}
              />
            )
          ) : (
            <AuthStack />
          )}
        </NavigationContainer>
      </SafeAreaProvider>
    </AuthContext.Provider>
  );
}

const styles = StyleSheet.create({
  errorContainer: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
  },
  errorTitle: {
    fontSize: fonts.sizes.title,
    fontWeight: '800',
    color: colors.text,
    marginBottom: spacing.sm,
  },
  errorBody: {
    fontSize: fonts.sizes.body,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: spacing.xl,
  },
  retryBtn: {
    backgroundColor: colors.primary,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.md,
  },
  retryBtnText: {
    color: colors.textOnPrimary,
    fontWeight: '700',
    fontSize: fonts.sizes.body,
  },
});