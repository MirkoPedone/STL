import React, { useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Colors,
  Radii,
  Spacing,
  hapticError,
  hapticSuccess,
  hapticTap,
} from '../theme/tokens';
import type { AppSettings, SavedModelItem, ServerStatus } from '../types/models';
import { shareModelFile } from '../services/storage';
import { GlassCard } from '../components/GlassCard';
import { PressButton } from '../components/PressButton';

interface LibrarySettingsScreenProps {
  models: SavedModelItem[];
  activeModelId: string | null;
  settings: AppSettings;
  serverStatus: ServerStatus | null;
  serverOnline: boolean;
  onSelectModel: (item: SavedModelItem) => void;
  onDeleteModel: (id: string) => void;
  onSaveSettings: (next: AppSettings) => Promise<boolean>;
}

export const LibrarySettingsScreen: React.FC<LibrarySettingsScreenProps> = ({
  models,
  activeModelId,
  settings,
  serverStatus,
  serverOnline,
  onSelectModel,
  onDeleteModel,
  onSaveSettings,
}) => {
  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  const [geminiApiKey, setGeminiApiKey] = useState(settings.geminiApiKey);
  const [hfToken, setHfToken] = useState(settings.hfToken);
  const [showSecrets, setShowSecrets] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);

  const handleSaveAndTest = async () => {
    setTesting(true);
    setSaveNote(null);
    try {
      const ok = await onSaveSettings({
        serverUrl: serverUrl.trim(),
        geminiApiKey: geminiApiKey.trim(),
        hfToken: hfToken.trim(),
      });
      if (ok) {
        hapticSuccess();
        setSaveNote('Salvato nel Keychain/Keystore cifrato e connesso al backend!');
      } else {
        hapticError();
        setSaveNote('Impostazioni salvate, ma backend non raggiungibile su questo indirizzo.');
      }
    } finally {
      setTesting(false);
    }
  };

  const handleShare = async (item: SavedModelItem) => {
    try {
      await shareModelFile(item);
      hapticSuccess();
    } catch (err) {
      Alert.alert('Errore', err instanceof Error ? err.message : 'Impossibile condividere il file.');
    }
  };

  return (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.heroHeader}>
        <Text style={styles.heroKicker}>LIBRERIA &amp; CONNESSIONE</Text>
        <Text style={styles.heroTitle}>Modelli Salvati</Text>
        <Text style={styles.heroSub}>
          Tutti i modelli 3D generati restano salvati offline sul telefono pronti per la condivisione.
        </Text>
      </View>

      {/* Saved 3D Models List */}
      <GlassCard>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>I tuoi file 3D ({models.length})</Text>
        </View>

        {models.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="folder-open-outline" size={32} color={Colors.textMuted} />
            <Text style={styles.emptyText}>
              Nessun modello salvato ancora. Genera un oggetto da Foto o CAD e comparirà qui.
            </Text>
          </View>
        ) : (
          <View style={styles.modelsList}>
            {models.map((item) => {
              const isSelected = item.id === activeModelId;
              const kb = item.sizeBytes > 0 ? `${(item.sizeBytes / 1024).toFixed(0)} KB` : '';
              return (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    hapticTap();
                    onSelectModel(item);
                  }}
                  style={[styles.modelRow, isSelected && styles.modelRowActive]}
                >
                  <View style={styles.formatPill}>
                    <Text style={styles.formatPillText}>{item.format.toUpperCase()}</Text>
                  </View>

                  <View style={{ flex: 1 }}>
                    <Text style={styles.modelName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.modelMeta} numberOfLines={1}>
                      {item.sourceLabel} {kb ? `· ${kb}` : ''}
                    </Text>
                  </View>

                  <Pressable
                    onPress={() => handleShare(item)}
                    style={styles.iconActionBtn}
                    accessibilityLabel={`Condividi ${item.name}`}
                  >
                    <Ionicons name="share-outline" size={18} color={Colors.primary} />
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      hapticTap();
                      onDeleteModel(item.id);
                    }}
                    style={styles.iconActionBtn}
                    accessibilityLabel={`Elimina ${item.name}`}
                  >
                    <Ionicons name="trash-outline" size={17} color={Colors.danger} />
                  </Pressable>
                </Pressable>
              );
            })}
          </View>
        )}
      </GlassCard>

      {/* Backend & Secure API Keys */}
      <GlassCard>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Server Backend &amp; Chiavi API</Text>
          <View style={[styles.statusBadge, serverOnline ? styles.statusOk : styles.statusErr]}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: serverOnline ? Colors.success : Colors.danger },
              ]}
            />
            <Text
              style={[
                styles.statusText,
                { color: serverOnline ? Colors.success : Colors.danger },
              ]}
            >
              {serverOnline ? 'Online' : 'Offline'}
            </Text>
          </View>
        </View>

        <Text style={styles.fieldHint}>
          In Wi-Fi locale inserisci l’IP del tuo Mac (es. http://192.168.1.10:3001) oppure l’URL cloud del server Express.
        </Text>

        <Text style={styles.label}>URL Backend</Text>
        <TextInput
          style={styles.input}
          value={serverUrl}
          onChangeText={setServerUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="http://192.168.1.10:3001"
          placeholderTextColor={Colors.textMuted}
        />

        <Text style={styles.label}>
          Gemini API Key (opzionale {serverStatus?.hasGeminiKey ? '· già attiva su server' : ''})
        </Text>
        <TextInput
          style={styles.input}
          value={geminiApiKey}
          onChangeText={setGeminiApiKey}
          secureTextEntry={!showSecrets}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="AIza..."
          placeholderTextColor={Colors.textMuted}
        />

        <Text style={styles.label}>
          Hugging Face Token (opzionale {serverStatus?.hasHfToken ? '· già attivo su server' : ''})
        </Text>
        <TextInput
          style={styles.input}
          value={hfToken}
          onChangeText={setHfToken}
          secureTextEntry={!showSecrets}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="hf_..."
          placeholderTextColor={Colors.textMuted}
        />

        <View style={styles.settingsActions}>
          <PressButton
            label={showSecrets ? 'Nascondi' : 'Mostra chiavi'}
            icon={showSecrets ? 'eye-off-outline' : 'eye-outline'}
            variant="secondary"
            compact
            onPress={() => setShowSecrets((v) => !v)}
          />
          <PressButton
            label="Salva e Verifica"
            icon="checkmark-circle"
            variant="primary"
            compact
            loading={testing}
            onPress={handleSaveAndTest}
            style={{ flex: 1 }}
          />
        </View>

        {saveNote && <Text style={styles.saveNote}>{saveNote}</Text>}
      </GlassCard>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scrollContent: {
    padding: Spacing.lg,
    paddingBottom: 120,
    gap: Spacing.md,
  },
  heroHeader: {
    gap: 4,
    paddingHorizontal: 2,
  },
  heroKicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: Colors.primary,
  },
  heroTitle: {
    fontSize: 27,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: -0.6,
  },
  heroSub: {
    fontSize: 13.5,
    color: Colors.textSecondary,
    lineHeight: 19,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 20,
    gap: 8,
  },
  emptyText: {
    fontSize: 13,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  modelsList: {
    gap: 8,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: Radii.md,
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  modelRowActive: {
    backgroundColor: Colors.surfaceTonal,
    borderColor: Colors.primary,
  },
  formatPill: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: Colors.surfaceElevated,
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
  },
  formatPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: Colors.primary,
  },
  modelName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  modelMeta: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  iconActionBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: Colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.pill,
    borderWidth: 1,
  },
  statusOk: {
    backgroundColor: Colors.successBg,
    borderColor: Colors.successBorder,
  },
  statusErr: {
    backgroundColor: Colors.dangerBg,
    borderColor: Colors.dangerBorder,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  fieldHint: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    lineHeight: 17,
    marginBottom: 10,
  },
  label: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.textSecondary,
    marginTop: 8,
    marginBottom: 4,
  },
  input: {
    backgroundColor: Colors.surfaceInput,
    borderWidth: 1,
    borderColor: Colors.borderSpecular,
    borderRadius: Radii.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Colors.textPrimary,
    fontSize: 14,
  },
  settingsActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  saveNote: {
    fontSize: 12.5,
    color: Colors.primary,
    marginTop: 10,
  },
});
