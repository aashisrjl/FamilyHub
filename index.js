// Register background handlers before the app starts: Android may launch the
// JS bundle with no screen just to run an alarm's Stop / Snooze button press.
import './lib/alarm-actions';
import 'expo-router/entry';
