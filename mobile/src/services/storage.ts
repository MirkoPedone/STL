import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { AppSettings, SavedModelItem } from '../types/models';

const SERVER_URL_KEY = 'stlforge:server_url:v1';
const LIBRARY_KEY = 'stlforge:library:v1';
const GEMINI_KEY_STORE = 'stlforge_gemini_api_key';
const HF_TOKEN_STORE = 'stlforge_hf_token';

// Works immediately over USB via `adb reverse tcp:3001 tcp:3001` (editable in Settings for Wi-Fi/Cloud)
export const DEFAULT_SERVER_URL = 'http://localhost:3001';

export function getModelsDirectory(): Directory {
  const dir = new Directory(Paths.document, 'models');
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

export function getViewsCacheDirectory(): Directory {
  const dir = new Directory(Paths.cache, 'gemini-views');
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

export async function loadAppSettings(): Promise<AppSettings> {
  const serverUrl = (await AsyncStorage.getItem(SERVER_URL_KEY)) || DEFAULT_SERVER_URL;
  let geminiApiKey = '';
  let hfToken = '';
  try {
    geminiApiKey = (await SecureStore.getItemAsync(GEMINI_KEY_STORE)) || '';
    hfToken = (await SecureStore.getItemAsync(HF_TOKEN_STORE)) || '';
  } catch {
    // SecureStore may be unavailable on web preview
  }
  return { serverUrl: serverUrl.replace(/\/+$/, ''), geminiApiKey, hfToken };
}

export async function saveAppSettings(settings: AppSettings): Promise<void> {
  const cleanUrl = settings.serverUrl.trim().replace(/\/+$/, '') || DEFAULT_SERVER_URL;
  await AsyncStorage.setItem(SERVER_URL_KEY, cleanUrl);
  try {
    if (settings.geminiApiKey.trim()) {
      await SecureStore.setItemAsync(GEMINI_KEY_STORE, settings.geminiApiKey.trim());
    } else {
      await SecureStore.deleteItemAsync(GEMINI_KEY_STORE);
    }
    if (settings.hfToken.trim()) {
      await SecureStore.setItemAsync(HF_TOKEN_STORE, settings.hfToken.trim());
    } else {
      await SecureStore.deleteItemAsync(HF_TOKEN_STORE);
    }
  } catch {
    // ignore on unsupported platforms
  }
}

export async function loadSavedModels(): Promise<SavedModelItem[]> {
  try {
    const raw = await AsyncStorage.getItem(LIBRARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedModelItem[];
    if (!Array.isArray(parsed)) return [];
    // Verify files still exist on disk
    return parsed.filter((item) => {
      try {
        return new File(item.localUri).exists;
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}

export async function saveModelsList(models: SavedModelItem[]): Promise<void> {
  await AsyncStorage.setItem(LIBRARY_KEY, JSON.stringify(models));
}

export async function deleteSavedModelFile(localUri: string): Promise<void> {
  try {
    const f = new File(localUri);
    if (f.exists) {
      f.delete();
    }
  } catch {
    // ignore
  }
}

export async function writeBase64ImageToCache(
  base64: string,
  fileName: string
): Promise<string> {
  const dir = getViewsCacheDirectory();
  const safeName = `${Date.now()}_${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const target = new File(dir, safeName);
  await target.write(base64, { encoding: 'base64' });
  return target.uri;
}

export async function downloadRemoteModelToDisk(params: {
  fullUrl: string;
  fileName: string;
  format: 'glb' | 'stl';
  sourceLabel: string;
  dimensionsMm?: { x: number; y: number; z: number };
  triangles?: number;
  volumeCm3?: number;
}): Promise<SavedModelItem> {
  const dir = getModelsDirectory();
  const cleanName = params.fileName
    .replace(/\.(glb|stl|obj|ply)$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 48) || 'modello_3d';
  const id = `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const targetFile = new File(dir, `${cleanName}_${id.slice(-4)}.${params.format}`);

  const downloaded = await File.downloadFileAsync(params.fullUrl, targetFile, {
    idempotent: true,
  });

  const info = downloaded.info();
  return {
    id,
    name: cleanName,
    format: params.format,
    localUri: downloaded.uri,
    sourceLabel: params.sourceLabel,
    createdAt: Date.now(),
    sizeBytes: info.size ?? 0,
    dimensionsMm: params.dimensionsMm,
    triangles: params.triangles,
    volumeCm3: params.volumeCm3,
  };
}

export async function readModelAsBase64(localUri: string): Promise<string> {
  const file = new File(localUri);
  return file.base64();
}

export async function shareModelFile(item: SavedModelItem): Promise<void> {
  const available = await Sharing.isAvailableAsync();
  if (!available) {
    throw new Error('La condivisione file nativa non è disponibile su questo dispositivo.');
  }
  await Sharing.shareAsync(item.localUri, {
    dialogTitle: `Condividi ${item.name}.${item.format}`,
    mimeType: item.format === 'stl' ? 'model/stl' : 'model/gltf-binary',
    UTI: item.format === 'stl' ? 'public.standard-tesselated-geometry-format' : 'model/gltf-binary',
  });
}
