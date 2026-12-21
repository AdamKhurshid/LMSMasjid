import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import api from '../api';
import AdminSidebar from '../components/AdminSidebar';
import DashboardShell from '../components/DashboardShell';
import { useAuth } from '../context/AuthContext';

export default function AdminDashboard({ navigation }) {
  const { setAuthenticated } = useAuth();
  const [admin, setAdmin] = useState(null);
  const [courses, setCourses] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const [classesRes, userRes, noticesRes] = await Promise.allSettled([
        api.get('/admin/classes/'),
        api.get('/current_user/'),
        api.get('/announcements/'),
      ]);

      if (classesRes.status === 'fulfilled') setCourses(classesRes.value.data ?? []);
      if (userRes.status === 'fulfilled') setAdmin(userRes.value.data ?? null);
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
  const nextClass = courses[0];
  const adminName = [admin?.first_name, admin?.last_name].filter(Boolean).join(' ') || 'Admin';

  const stats = [
    { icon: 'account-multiple', value: totalStudents, label: 'Enrolled Students' },
    { icon: 'school', value: courses.length, label: 'Active Class Sections' },
    { icon: 'clock-start', value: nextClass?.schedule?.split(' - ')[0] ?? '—', label: 'Next Session' },
  ];

  return (
    <DashboardShell
      userLabel={adminName}
      greeting={`Admin ${admin?.first_name ?? ''}`}
      subGreeting="Al-Hidaya Admin Portal Dashboard — Manage users, classes and students."
      stats={stats}
      courses={courses}
      announcements={announcements}
      sectionTitle="Al-Hidaya Courses"
      refreshing={refreshing}
      onRefresh={() => loadData(true)}
      onSelectCourse={(course) => navigation.navigate('StudentRoster', { course })}
      onSignOut={handleSignOut}
      renderSidebar={({ courses: navCourses, onNavigate, onSignOut: signOut, onClose }) => (
        <AdminSidebar
          courses={navCourses}
          activeId="dashboard"
          onNavigate={onNavigate}
          onSignOut={signOut}
          onClose={onClose}
        />
      )}
    />
  );
}