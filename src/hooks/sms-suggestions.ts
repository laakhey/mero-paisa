/**
 * Bank-SMS suggestions: on Android builds that include the local
 * `modules/sms-listener` module, each new incoming bank alert raises a
 * notification that opens a pre-filled transaction form. Only new messages
 * are read (RECEIVE_SMS); the inbox never is.
 *
 * Expo Go, iOS and web do not have the module, so the feature is simply not
 * offered there; pasting a message into the transaction form still works.
 */

import { requireOptionalNativeModule } from 'expo';
import { useCallback, useEffect, useState } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';

type SmsListenerModule = {
  isEnabled(): boolean;
  setEnabled(enabled: boolean): void;
};

const native = Platform.OS === 'android' ? requireOptionalNativeModule<SmsListenerModule>('SmsListener') : null;

export const smsSuggestionsAvailable = native !== null;

export type EnableResult = 'enabled' | 'sms-denied' | 'notifications-denied';

async function hasSmsPermission(): Promise<boolean> {
  return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS);
}

async function enable(): Promise<EnableResult> {
  if (!native) return 'sms-denied';
  const sms = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS, {
    title: 'Suggest transactions from bank SMS',
    message:
      'Mero Paisa reads new incoming bank and wallet alerts on this phone to suggest a transaction. Messages are never uploaded or stored, and old messages are never read.',
    buttonPositive: 'Allow',
    buttonNegative: 'Not now',
  });
  if (sms !== PermissionsAndroid.RESULTS.GRANTED) return 'sms-denied';
  // Android 13+ needs explicit permission for the suggestion notification.
  if (Number(Platform.Version) >= 33) {
    const post = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    if (post !== PermissionsAndroid.RESULTS.GRANTED) return 'notifications-denied';
  }
  native.setEnabled(true);
  return 'enabled';
}

/** The settings switch: reflects both the opt-in and the SMS permission still being granted. */
export function useSmsSuggestions() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (!native) return;
    let cancelled = false;
    hasSmsPermission().then((granted) => {
      if (cancelled) return;
      // Permission revoked in system settings: the switch shows off.
      setEnabled(granted && native.isEnabled());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = useCallback(async (next: boolean): Promise<EnableResult | null> => {
    if (!native) return null;
    if (!next) {
      native.setEnabled(false);
      setEnabled(false);
      return null;
    }
    const result = await enable();
    setEnabled(result === 'enabled');
    return result;
  }, []);

  return { available: smsSuggestionsAvailable, enabled, toggle };
}
