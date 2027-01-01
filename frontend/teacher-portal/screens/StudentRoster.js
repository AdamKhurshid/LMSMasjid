import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import ClassModeTabs from '../components/ClassModeTabs';
import { colors } from '../constants/theme';
import { getClassMode } from '../utils/classMode';
import AssignmentRoster from './AssignmentRoster';
import LogRoster from './LogRoster';

// Keep assignment attendance and log attendance in separate roster components.
// In a hybrid class the tabs select one data source at a time rather than
// combining their records.
export default function StudentRoster({ route, navigation }) {
  const params = route.params ?? {};
  const course = params.course ?? {};
  const mode = getClassMode(course, course.stats);
  const requestedTab = params.initialTab === 'logs' ? 'logs' : 'assignments';
  const [activeTab, setActiveTab] = useState(requestedTab);

  useEffect(() => {
    setActiveTab(requestedTab);
  }, [requestedTab, mode.mode]);

  if (!mode.assignmentBased) {
    return <LogRoster route={route} navigation={navigation} />;
  }

  if (!mode.logBased) {
    return <AssignmentRoster route={route} navigation={navigation} />;
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ClassModeTabs value={activeTab} onChange={setActiveTab} />
      <View style={styles.content}>
        {activeTab === 'logs' ? (
          <LogRoster route={route} navigation={navigation} />
        ) : (
          <AssignmentRoster route={route} navigation={navigation} />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1 },
});
