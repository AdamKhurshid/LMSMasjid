import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import ClassModeTabs from '../components/ClassModeTabs';
import { colors } from '../constants/theme';
import { getClassMode } from '../utils/classMode';
import StudentAssignmentsScreen from './StudentAssignmentsScreen';
import StudentLogsScreen from './StudentLogsScreen';

// StudentView remains the navigation entry point. The actual assignment and
// daily-log screens are kept separate so each mode only calls its own APIs.
export default function StudentView({ navigation, route }) {
  const params = route.params ?? {};
  const course = params.course ?? {};
  const mode = getClassMode(course, course.stats);
  const requestedTab = params.initialTab === 'logs' ? 'logs' : 'assignments';
  const [activeTab, setActiveTab] = useState(requestedTab);

  useEffect(() => {
    setActiveTab(requestedTab);
  }, [requestedTab, mode.mode]);

  if (!mode.assignmentBased) {
    return <StudentLogsScreen navigation={navigation} route={route} />;
  }

  if (!mode.logBased) {
    return <StudentAssignmentsScreen navigation={navigation} route={route} />;
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ClassModeTabs value={activeTab} onChange={setActiveTab} />
      <View style={styles.content}>
        {activeTab === 'logs' ? (
          <StudentLogsScreen navigation={navigation} route={route} />
        ) : (
          <StudentAssignmentsScreen navigation={navigation} route={route} />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1 },
});
