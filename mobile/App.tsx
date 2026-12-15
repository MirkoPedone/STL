import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Radii, hapticSelection, isIOS } from './src/theme/tokens';
import type {
  AppSettings,
  MobileTabId,
  SavedModelItem,
  ServerStatus,
} from './src/types/models';
import {
  DEFAULT_SERVER_URL,
  deleteSavedModelFile,
  loadAppSettings,
  loadSavedModels,
  saveAppSettings,
  saveModelsList,
} from './src/services/storage';
import { fetchServerStatus } from './src/services/api';
import { OrganicScreen } from './src/screens/OrganicScreen';
import { CadScreen } from './src/screens/CadScreen';
import { ViewerScreen } from './src/screens/ViewerScreen';
import { LibrarySettingsScreen } from './src/screens/LibrarySettingsScreen';

const TABS: Array<{
  id: MobileTabId;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}> = [
  { id: 'organic', label: 'Foto 3D', icon: 'sparkles-outline', activeIcon: 'sparkles' },
  { id: 'cad', label: 'CAD mm', icon: 'construct-outline', activeIcon: 'construct' },
  { id: 'viewer', label: '3D View', icon: 'cube-outline', activeIcon: 'cube' },
  { id: 'library', label: 'Libreria', icon: 'folder-outline', activeIcon: 'folder' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<MobileTabId>('organic');
  const [settings, setSettings] = useState<AppSettings>({
    serverUrl: DEFAULT_SERVER_URL,
    geminiApiKey: '',
    hfToken: '',
  });
  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [serverOnline, setServerOnline] = useState(false);

  const [models, setModels] = useState<SavedModelItem[]>([]);
  const [activeModelId, setActiveModelId] = useState<string | null>(null);

  const checkServer = async (cfg: AppSettings): Promise<boolean> => {
    try {
      const st = await fetchServerStatus(cfg);
      setServerStatus(st);
      setServerOnline(true);
      return true;
    } catch {
      setServerOnline(false);
      return false;
    }
  };

  useEffect(() => {
    void (async () => {
      const [loadedCfg, loadedModels] = await Promise.all([
        loadAppSettings(),
        loadSavedModels(),
      ]);
      setSettings(loadedCfg);
      setModels(loadedModels);
      if (loadedModels[0]) {
        setActiveModelId(loadedModels[0].id);
      }
      await checkServer(loadedCfg);
    })();
  }, []);

  const handleModelCreated = (item: SavedModelItem) => {
    setModels((prev) => {
      const next = [item, ...prev];
      void saveModelsList(next);
      return next;
    });
    setActiveModelId(item.id);
    setActiveTab('viewer');
  };

  const handleDeleteModel = (id: string) => {
    const target = models.find((m) => m.id === id);
    if (target) {
      void deleteSavedModelFile(target.localUri);
    }
    const next = models.filter((m) => m.id !== id);
    setModels(next);
    void saveModelsList(next);
    if (activeModelId === id) {
      setActiveModelId(next[0]?.id ?? null);
    }
  };

  const handleSaveSettings = async (next: AppSettings): Promise<boolean> => {
    await saveAppSettings(next);
    setSettings(next);
    return checkServer(next);
  };

  const activeModel = models.find((m) => m.id === activeModelId) ?? null;

  return (
    <SafeAreaProvider>
      <View style={styles.root}>
        <StatusBar style="light" />
        <LinearGradient
          colors={[Colors.bgAmbientTop, Colors.bgAmbientBottom, '#05070B']}
          locations={[0, 0.35, 1]}
          style={StyleSheet.absoluteFill}
        />

        {/* Sleek Top Brand Bar */}
        <SafeAreaView edges={['top']} style={styles.topSafe}>
          <View style={styles.topBar}>
            <View style={styles.brandRow}>
              <LinearGradient
                colors={Colors.primaryGradient}
                style={styles.brandIconBox}
              >
                <Ionicons name="cube" size={16} color={Colors.textOnAccent} />
              </LinearGradient>
              <View>
                <Text style={styles.brandTitle}>STL Forge 3D</Text>
                <Text style={styles.brandSub}>Foto → 3D &amp; CAD Parametrico</Text>
              </View>
            </View>

            <Pressable
              onPress={() => {
                hapticSelection();
                setActiveTab('library');
              }}
              style={[
                styles.connPill,
                serverOnline ? styles.connPillOk : styles.connPillOff,
              ]}
            >
              <View
                style={[
                  styles.connDot,
                  { backgroundColor: serverOnline ? Colors.success : Colors.warning },
                ]}
              />
              <Text style={styles.connText}>
                {serverOnline ? 'Server OK' : 'Configura IP'}
              </Text>
            </Pressable>
          </View>
        </SafeAreaView>

        {/* Active Screen */}
        <View style={styles.screenHost}>
          {activeTab === 'organic' && (
            <OrganicScreen
              settings={settings}
              serverStatus={serverStatus}
              onModelCreated={handleModelCreated}
            />
          )}
          {activeTab === 'cad' && (
            <CadScreen
              settings={settings}
              serverStatus={serverStatus}
              onModelCreated={handleModelCreated}
            />
          )}
          {activeTab === 'viewer' && (
            <ViewerScreen
              activeModel={activeModel}
              onGoCreate={() => setActiveTab('organic')}
            />
          )}
          {activeTab === 'library' && (
            <LibrarySettingsScreen
              models={models}
              activeModelId={activeModelId}
              settings={settings}
              serverStatus={serverStatus}
              serverOnline={serverOnline}
              onSelectModel={(item) => {
                setActiveModelId(item.id);
                setActiveTab('viewer');
              }}
              onDeleteModel={handleDeleteModel}
              onSaveSettings={handleSaveSettings}
            />
          )}
        </View>

        {/* Floating 2026 Liquid Glass / Material 3 Expressive Pill Navigation Bar */}
        <SafeAreaView edges={['bottom']} style={styles.floatingNavWrap} pointerEvents="box-none">
          <View style={styles.navBarShell}>
            {isIOS && <BlurView intensity={55} tint="dark" style={StyleSheet.absoluteFill} />}
            <View style={styles.navBarInner}>
              {TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <Pressable
                    key={tab.id}
                    onPress={() => {
                      hapticSelection();
                      setActiveTab(tab.id);
                    }}
                    style={[styles.navItem, active && styles.navItemActive]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                  >
                    <Ionicons
                      name={active ? tab.activeIcon : tab.icon}
                      size={20}
                      color={active ? Colors.primary : Colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.navLabel,
                        active && styles.navLabelActive,
                      ]}
                    >
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </SafeAreaView>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  topSafe: {
    zIndex: 10,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brandIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.3,
  },
  brandSub: {
    fontSize: 11,
    color: Colors.textSecondary,
  },
  connPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: Radii.pill,
    borderWidth: 1,
  },
  connPillOk: {
    backgroundColor: Colors.successBg,
    borderColor: Colors.successBorder,
  },
  connPillOff: {
    backgroundColor: Colors.warningBg,
    borderColor: Colors.warningBorder,
  },
  connDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  connText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  screenHost: {
    flex: 1,
  },
  floatingNavWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 0,
    paddingBottom: isIOS ? 4 : 12,
  },
  navBarShell: {
    borderRadius: Radii.pill,
    overflow: 'hidden',
    backgroundColor: isIOS ? 'rgba(15, 22, 34, 0.78)' : '#141D2D',
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 20,
    elevation: 10,
  },
  navBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 6,
    gap: 4,
  },
  navItem: {
    flex: 1,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: Radii.pill,
    gap: 2,
  },
  navItemActive: {
    backgroundColor: Colors.surfaceTonal,
  },
  navLabel: {
    fontSize: 10.5,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  navLabelActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
});
