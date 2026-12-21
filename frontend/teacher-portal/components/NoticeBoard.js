import { StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { BRONZE_COLORS } from './dashboardTheme';

export default function NoticeBoard({ announcements = [] }) {
  return (
    <View style={styles.widget}>
      <View style={styles.headerRow}>
        <MaterialCommunityIcons name="bullhorn" size={26} color={BRONZE_COLORS.bronzeAccent} />
        <Text style={styles.heading}>Notice Board</Text>
      </View>

      <View style={styles.list}>
        {announcements.length === 0 ? (
          <Text style={styles.detail}>No announcements right now.</Text>
        ) : (
          announcements.map((a) => (
            <View key={a.id} style={styles.item}>
              <Text style={styles.date}>{a.date}</Text>
              <Text style={styles.title}>{a.title}</Text>
              <Text style={styles.detail}>{a.detail}</Text>
            </View>
          ))
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  widget: {
    backgroundColor: BRONZE_COLORS.surfaceWhite,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BRONZE_COLORS.borderLight,
    padding: 24,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 20,
    borderBottomWidth: 1,
    borderBottomColor: BRONZE_COLORS.borderLight,
    paddingBottom: 12,
  },
  heading: { fontSize: 18, fontWeight: '700', color: BRONZE_COLORS.textDark },
  list: { gap: 20 },
  item: { borderBottomWidth: 1, borderBottomColor: BRONZE_COLORS.borderLight, paddingBottom: 16 },
  date: { fontSize: 13, color: BRONZE_COLORS.bronzeBright, fontWeight: '700', marginBottom: 6 },
  title: { fontSize: 17, fontWeight: '700', color: BRONZE_COLORS.textDark },
  detail: { fontSize: 15, color: BRONZE_COLORS.textMuted, marginTop: 6, lineHeight: 22 },
});