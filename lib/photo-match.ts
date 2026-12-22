import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import jpeg from 'jpeg-js';
import { SIG_SIZE, signatureFromRGBA, type PhotoSignature } from './photo-signature';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^,]+,/, '').replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const n =
      (B64.indexOf(clean[i]) << 18) |
      (B64.indexOf(clean[i + 1]) << 12) |
      ((B64.indexOf(clean[i + 2]) & 63) << 6) |
      (B64.indexOf(clean[i + 3]) & 63);
    out[o++] = (n >> 16) & 255;
    if (clean[i + 2] !== undefined) out[o++] = (n >> 8) & 255;
    if (clean[i + 3] !== undefined) out[o++] = n & 255;
  }
  return out.subarray(0, o);
}

/** Opens the camera. Returns the photo's uri, or null if cancelled. */
export async function takeMissionPhoto(): Promise<string | null> {
  if (Platform.OS !== 'web') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('Camera permission is needed for the photo mission.');
  }
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7, allowsEditing: false });
  if (res.canceled || !res.assets?.[0]) return null;
  return res.assets[0].uri;
}

/** Signature used for matching (computed on a 64×64 thumbnail, offline). */
export async function photoSignature(uri: string): Promise<PhotoSignature> {
  const small = await manipulateAsync(uri, [{ resize: { width: SIG_SIZE, height: SIG_SIZE } }], {
    format: SaveFormat.JPEG,
    compress: 0.92,
    base64: true,
  });
  if (!small.base64) throw new Error('Could not read the photo.');
  const img = jpeg.decode(base64ToBytes(small.base64), { useTArray: true, formatAsRGBA: true });
  if (img.width !== SIG_SIZE || img.height !== SIG_SIZE) throw new Error('Could not read the photo.');
  return signatureFromRGBA(img.data);
}

/** Small preview kept with the alarm, so you can see where to go. */
export async function photoPreview(uri: string): Promise<string> {
  const p = await manipulateAsync(uri, [{ resize: { width: 360 } }], { format: SaveFormat.JPEG, compress: 0.6, base64: true });
  return `data:image/jpeg;base64,${p.base64}`;
}
