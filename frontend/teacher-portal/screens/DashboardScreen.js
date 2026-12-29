import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import api from '../api';
import DashboardShell from '../components/DashboardShell';
import Sidebar from '../components/Sidebar';
import { useAuth } from '../context/AuthContext';

export default function Dashboard({ navigation }) {
  const { setAuthenticated } = useAuth();
  const [teacher, setTeacher] = useState(null);
  const [courses, setCourses] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const [classesRes, userRes, noticesRes] = await Promise.allSettled([
        api.get('/select_classes/'),
        api.get('/current_user/'),
        api.get('/announcements/'),
      ]);

      if (classesRes.status === 'fulfilled') setCourses(classesRes.value.data ?? []);
      if (userRes.status === 'fulfilled') setTeacher(userRes.value.data ?? null);
      if (noticesRes.status === 'fulfilled') setAnnouncements(noticesRes.value.data ?? []);
    } catch (error) {
      console.error(error);
    } finally {
      if (isRefresh) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  async function handleSignOut() {
    await AsyncStorage.multiRemove(['authToken', 'refreshToken', 'rememberMe']);
    setAuthenticated(false);
  }

  const totalStudents = courses.reduce((sum, c) => sum + (Number(c.students) || 0), 0);
  const stats = [
    { icon: 'account-multiple', value: totalStudents, label: 'Enrolled Students' },
    { icon: 'school', value: courses.length, label: 'Active Class Sections' },
  ];

  return (
    <DashboardShell
      userLabel={teacher?.username ?? 'Teacher'}
      greeting={`Teacher ${teacher?.username ?? ''}`}
      subGreeting="Al-Hidaya Teacher Portal Dashboard — Manage your active classes, assignments, and attendance."
      stats={stats}
      courses={courses}
      announcements={announcements}
      sectionTitle="Your Teaching Courses"
      primaryAction={{
        label: 'Create Class',
        icon: 'add-circle-outline',
        onPress: () => navigation.navigate('CreateClassAccounts'),
      }}
      refreshing={refreshing}
      onRefresh={() => loadData(true)}
      onSelectCourse={(course) => navigation.navigate('StudentRoster', { course })}
      onSignOut={handleSignOut}
      renderSidebar={({ courses: navCourses, onNavigate, onSignOut: signOut, onClose }) => (
        <Sidebar
          courses={navCourses}
          activeId={navCourses[0]?.id}
          onNavigate={onNavigate}
          onSignOut={signOut}
          onClose={onClose}
        />
      )}
    />
  );
}