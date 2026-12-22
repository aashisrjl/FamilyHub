import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '@/lib/supabase';

const BUCKET = 'avatars';

/** Lets the user pick and crop a square photo. Returns its local uri, or null. */
export async function pickProfilePhoto(source: 'library' | 'camera'): Promise<{ uri: string; mimeType?: string } | null> {
  const opts: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.6,
  };
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('Camera permission is needed to take a photo.');
  } else if (Platform.OS !== 'web') {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) throw new Error('Photo access is needed to choose a picture.');
  }
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (res.canceled || !res.assets?.[0]) return null;
  return { uri: res.assets[0].uri, mimeType: res.assets[0].mimeType ?? undefined };
}

/** Uploads to avatars/<userId>/… and returns the public URL. */
export async function uploadProfilePhoto(userId: string, uri: string, mimeType?: string): Promise<string> {
  const res = await fetch(uri);
  let body: Blob | ArrayBuffer;
  let type = mimeType || 'image/jpeg';
  if (Platform.OS === 'web') {
    const blob = await res.blob();
    type = blob.type || type;
    body = blob;
  } else {
    body = await res.arrayBuffer();
  }
  const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
  const path = `${userId}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: type, upsert: false });
  if (error) throw new Error(error.message);
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Deletes a previous photo if it was one of ours (not e.g. a Google picture). */
export async function deleteProfilePhoto(url: string | null | undefined) {
  if (!url) return;
  const marker = `/storage/v1/object/public/${BUCKET}/`;
  const i = url.indexOf(marker);
  if (i === -1) return;
  await supabase.storage.from(BUCKET).remove([decodeURIComponent(url.slice(i + marker.length))]).catch(() => {});
}
