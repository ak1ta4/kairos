import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import * as Sharing from 'expo-sharing';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Ionicons } from '@expo/vector-icons';
import { api, getStoredServerUrl } from '../lib/api';
import { useTheme } from '../theme';
import type { FileEntry, FileKind, FileRoot, FileTextResponse } from '../types';

export interface FilesModalProps {
  visible: boolean;
  deviceId: string;
  deviceName: string;
  onClose: () => void;
}

type ViewMode = 'grid' | 'list';
type SortMode = 'name' | 'date' | 'size';
type MediaFilter = 'all' | 'image' | 'video';

const SCREEN_WIDTH = Dimensions.get('window').width;
const GRID_HORIZONTAL_PADDING = 16;
const GRID_GAP = 10;
const GRID_TILE_WIDTH = Math.floor(
  (SCREEN_WIDTH - GRID_HORIZONTAL_PADDING * 2 - GRID_GAP * 2) / 3
);

function normalizeDeviceParam(deviceId: string): string {
  if (deviceId === 'pc') return 'pc-principal';
  return deviceId;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatShortDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
  });
}

function getExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1, dot + 6).toUpperCase();
}

function getKindMeta(
  kind: FileKind,
  theme: ReturnType<typeof useTheme>['theme']
): {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  bg: string;
} {
  switch (kind) {
    case 'folder':
      return {
        icon: 'folder',
        color: theme.accent,
        bg: theme.accentSoft,
      };
    case 'image':
      return {
        icon: 'image-outline',
        color: theme.gruvAqua,
        bg: 'rgba(142, 192, 124, 0.16)',
      };
    case 'video':
      return {
        icon: 'videocam-outline',
        color: theme.gruvRed,
        bg: theme.dangerSoft,
      };
    case 'audio':
      return {
        icon: 'musical-notes-outline',
        color: theme.gruvYellow,
        bg: theme.warningSoft,
      };
    case 'pdf':
      return {
        icon: 'document-text-outline',
        color: theme.gruvRed,
        bg: theme.dangerSoft,
      };
    case 'text':
      return {
        icon: 'code-slash-outline',
        color: theme.gruvAqua,
        bg: 'rgba(142, 192, 124, 0.16)',
      };
    case 'archive':
      return {
        icon: 'archive-outline',
        color: theme.gruvYellow,
        bg: theme.warningSoft,
      };
    default:
      return {
        icon: 'document-outline',
        color: theme.textSecondary,
        bg: theme.glassFillSubtle,
      };
  }
}

function VideoStreamPlayer({
  uri,
  mode,
  onTryCompat,
  onRetry,
  onSave,
}: {
  uri: string;
  mode: 'direct' | 'transcode';
  onTryCompat?: () => void;
  onRetry: () => void;
  onSave: () => void;
}) {
  const { theme } = useTheme();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const source = useMemo(
    () => ({
      uri,
      contentType: mode === 'transcode' ? ('hls' as const) : ('auto' as const),
    }),
    [uri, mode]
  );

  const player = useVideoPlayer(source, (p) => {
    p.loop = false;
    p.play();
  });

  useEffect(() => {
    setStatus('loading');
    setErrMsg(null);
    const sub = player.addListener('statusChange', ({ status: next, error }) => {
      if (next === 'readyToPlay') {
        setStatus('ready');
        setErrMsg(null);
      } else if (next === 'error') {
        setStatus('error');
        setErrMsg(
          error?.message ||
            'iOS no pudo decodificar este vídeo en reproducción directa.'
        );
      } else if (next === 'loading') {
        setStatus('loading');
      }
    });
    return () => {
      sub.remove();
    };
  }, [player, uri]);

  return (
    <View style={styles.videoPreviewWrap}>
      <VideoView
        player={player}
        style={styles.videoPreview}
        nativeControls
        fullscreenOptions={{ enable: true }}
        allowsPictureInPicture
        contentFit="contain"
      />
      <View
        pointerEvents="none"
        style={[
          styles.videoModePill,
          {
            backgroundColor: 'rgba(0,0,0,0.62)',
            borderColor: 'rgba(255,255,255,0.18)',
          },
        ]}
      >
        <Text style={styles.videoModeText}>
          {mode === 'transcode' ? 'Compatible (HLS)' : 'Directo'}
        </Text>
      </View>
      {status === 'loading' ? (
        <View pointerEvents="none" style={styles.videoOverlay}>
          <ActivityIndicator size="large" color={theme.accent} />
          <Text style={styles.videoOverlayText}>
            {mode === 'transcode' ? 'Convirtiendo vídeo para iPhone…' : 'Cargando vídeo…'}
          </Text>
        </View>
      ) : null}
      {status === 'error' ? (
        <View style={styles.videoOverlay}>
          <Ionicons name="alert-circle-outline" size={32} color="#FF6961" />
          <Text style={styles.videoOverlayTitle}>No se pudo reproducir</Text>
          {errMsg ? <Text style={styles.videoOverlaySub}>{errMsg}</Text> : null}
          <View style={styles.videoOverlayActions}>
            {mode === 'direct' && onTryCompat ? (
              <Pressable
                onPress={onTryCompat}
                style={[styles.videoActionBtn, { backgroundColor: theme.accent }]}
              >
                <Text style={[styles.videoActionBtnText, { color: theme.accentText }]}>
                  Modo compatibilidad
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={onRetry}
              style={[
                styles.videoActionBtn,
                { backgroundColor: 'rgba(255,255,255,0.16)' },
              ]}
            >
              <Text style={[styles.videoActionBtnText, { color: '#FFFFFF' }]}>
                Reintentar
              </Text>
            </Pressable>
            <Pressable
              onPress={onSave}
              style={[
                styles.videoActionBtn,
                { backgroundColor: 'rgba(255,255,255,0.12)' },
              ]}
            >
              <Text style={[styles.videoActionBtnText, { color: '#FFFFFF' }]}>
                Guardar
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function VideoPreviewPlayer({
  rootId,
  path,
  serverUrl,
  onSave,
}: {
  rootId: string;
  path: string;
  serverUrl: string;
  onSave: () => void;
}) {
  const { theme } = useTheme();
  const [attempt, setAttempt] = useState(0);
  const [forceCompat, setForceCompat] = useState(false);
  const [ticket, setTicket] = useState<{
    url: string;
    mode: 'direct' | 'transcode';
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setForceCompat(false);
    setAttempt(0);
  }, [rootId, path]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setTicket(null);
    const resolveBase = async () => {
      const raw = serverUrl || (await getStoredServerUrl().catch(() => ''));
      const base = raw.replace(/\/+$/, '');
      if (!base) {
        throw new Error('No se encontró la dirección del servidor.');
      }
      return base;
    };
    Promise.all([
      resolveBase(),
      api.createVideoStreamTicket(rootId, path, forceCompat),
    ])
      .then(([base, res]) => {
        if (!active) return;
        setTicket({
          url: `${base}${res.stream_path}`,
          mode: res.mode,
        });
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo preparar la reproducción del vídeo.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [rootId, path, serverUrl, forceCompat, attempt]);

  if (loading) {
    return (
      <View style={styles.videoPreviewWrap}>
        <View style={styles.videoOverlay}>
          <ActivityIndicator size="large" color={theme.accent} />
          <Text style={styles.videoOverlayText}>
            {forceCompat ? 'Preparando conversión compatible…' : 'Preparando vídeo…'}
          </Text>
        </View>
      </View>
    );
  }

  if (error || !ticket) {
    return (
      <View style={styles.videoPreviewWrap}>
        <View style={styles.videoOverlay}>
          <Ionicons name="alert-circle-outline" size={32} color="#FF6961" />
          <Text style={styles.videoOverlayTitle}>Error al abrir el vídeo</Text>
          {error ? <Text style={styles.videoOverlaySub}>{error}</Text> : null}
          <View style={styles.videoOverlayActions}>
            <Pressable
              onPress={() => setAttempt((n) => n + 1)}
              style={[styles.videoActionBtn, { backgroundColor: theme.accent }]}
            >
              <Text style={[styles.videoActionBtnText, { color: theme.accentText }]}>
                Reintentar
              </Text>
            </Pressable>
            <Pressable
              onPress={onSave}
              style={[
                styles.videoActionBtn,
                { backgroundColor: 'rgba(255,255,255,0.16)' },
              ]}
            >
              <Text style={[styles.videoActionBtnText, { color: '#FFFFFF' }]}>
                Guardar
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <VideoStreamPlayer
      key={`${ticket.url}-${attempt}`}
      uri={ticket.url}
      mode={ticket.mode}
      onTryCompat={() => {
        setForceCompat(true);
        setAttempt((n) => n + 1);
      }}
      onRetry={() => setAttempt((n) => n + 1)}
      onSave={onSave}
    />
  );
}

export function FilesModal({
  visible,
  deviceId,
  deviceName,
  onClose,
}: FilesModalProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [roots, setRoots] = useState<FileRoot[]>([]);
  const [activeRootId, setActiveRootId] = useState<string | null>(null);
  const [currentPath, setCurrentPath] = useState<string>('');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loadingRoots, setLoadingRoots] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sortMode, setSortMode] = useState<SortMode>('date');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [savingLocal, setSavingLocal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FileEntry[] | null>(null);
  const [searching, setSearching] = useState(false);

  const [serverUrl, setServerUrl] = useState<string>('');
  const [authHeaders, setAuthHeaders] = useState<Record<string, string>>({});

  // Inline preview state
  const [previewEntry, setPreviewEntry] = useState<FileEntry | null>(null);
  const [previewText, setPreviewText] = useState<FileTextResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Inline prompt state (Create Folder / Rename)
  const [promptMode, setPromptMode] = useState<'mkdir' | 'rename' | null>(null);
  const [promptTarget, setPromptTarget] = useState<FileEntry | null>(null);
  const [promptValue, setPromptValue] = useState('');
  const [promptBusy, setPromptBusy] = useState(false);

  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeRoot = useMemo(
    () => roots.find((r) => r.id === activeRootId) ?? null,
    [roots, activeRootId]
  );

  const buildRawUrl = useCallback(
    (rootId: string, relPath: string, download = false) => {
      if (!serverUrl) return '';
      return `${serverUrl}/api/files/raw?root=${encodeURIComponent(
        rootId
      )}&path=${encodeURIComponent(relPath)}${download ? '&download=1' : ''}`;
    },
    [serverUrl]
  );

  const loadDirectory = useCallback(
    async (
      rootId: string,
      path: string,
      sort: SortMode,
      isRefresh = false
    ) => {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoadingFiles(true);
      }
      setError(null);
      try {
        const res = await api.listFiles(rootId, path, sort);
        setEntries(res.entries ?? []);
        setCurrentPath(res.path ?? path);
        setParentPath(res.parent ?? null);
      } catch (err) {
        setEntries([]);
        setError(
          err instanceof Error ? err.message : 'No se pudieron cargar los archivos.'
        );
      } finally {
        setLoadingFiles(false);
        setRefreshing(false);
      }
    },
    []
  );

  // Initialize when modal opens or device changes
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;

    const init = async () => {
      setLoadingRoots(true);
      setError(null);
      setSearchQuery('');
      setSearchResults(null);
      setMediaFilter('all');
      setPreviewEntry(null);
      try {
        const [url, headers, loadedRoots] = await Promise.all([
          getStoredServerUrl(),
          api.getAuthHeaders(),
          api.getFileRoots(normalizeDeviceParam(deviceId)),
        ]);
        if (cancelled) return;
        setServerUrl(url);
        setAuthHeaders(headers);
        setRoots(loadedRoots);
        const firstAvailable =
          loadedRoots.find((r) => r.available) ?? loadedRoots[0] ?? null;
        if (firstAvailable) {
          setActiveRootId(firstAvailable.id);
          setCurrentPath('');
          setParentPath(null);
          await loadDirectory(firstAvailable.id, '', sortMode);
        } else {
          setActiveRootId(null);
          setEntries([]);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'No se pudieron cargar las carpetas del dispositivo.'
          );
        }
      } finally {
        if (!cancelled) setLoadingRoots(false);
      }
    };

    init();
    return () => {
      cancelled = true;
    };
  }, [visible, deviceId]);

  // Debounced server-side search
  useEffect(() => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
    const q = searchQuery.trim();
    if (!q || !activeRootId) {
      setSearchResults(null);
      setSearching(false);
      return;
    }

    setSearching(true);
    searchTimerRef.current = setTimeout(async () => {
      try {
        const hits = await api.searchFiles(activeRootId, q);
        setSearchResults(hits);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Error al buscar archivos.'
        );
      } finally {
        setSearching(false);
      }
    }, 280);

    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, [searchQuery, activeRootId]);

  const handleSelectRoot = useCallback(
    (root: FileRoot) => {
      if (root.id === activeRootId) return;
      Haptics.selectionAsync().catch(() => {});
      setActiveRootId(root.id);
      setCurrentPath('');
      setParentPath(null);
      setSearchQuery('');
      setSearchResults(null);
      loadDirectory(root.id, '', sortMode);
    },
    [activeRootId, loadDirectory, sortMode]
  );

  const handleCycleSort = useCallback(() => {
    if (!activeRootId) return;
    Haptics.selectionAsync().catch(() => {});
    const order: SortMode[] = ['name', 'date', 'size'];
    const next = order[(order.indexOf(sortMode) + 1) % order.length];
    setSortMode(next);
    loadDirectory(activeRootId, currentPath, next);
  }, [activeRootId, currentPath, loadDirectory, sortMode]);

  const handleOpenEntry = useCallback(
    async (entry: FileEntry) => {
      if (!activeRootId) return;
      Haptics.selectionAsync().catch(() => {});

      if (entry.is_dir || entry.kind === 'folder') {
        setSearchQuery('');
        setSearchResults(null);
        loadDirectory(activeRootId, entry.path, sortMode);
        return;
      }

      setPreviewEntry(entry);
      setPreviewText(null);
      setPreviewError(null);

      if (entry.kind === 'text') {
        setLoadingPreview(true);
        try {
          const res = await api.getFileText(activeRootId, entry.path);
          setPreviewText(res);
        } catch (err) {
          setPreviewError(
            err instanceof Error ? err.message : 'No se pudo leer el archivo.'
          );
        } finally {
          setLoadingPreview(false);
        }
      }
    },
    [activeRootId, loadDirectory, sortMode]
  );

  const handleNavigateBreadcrumb = useCallback(
    (targetPath: string) => {
      if (!activeRootId) return;
      Haptics.selectionAsync().catch(() => {});
      loadDirectory(activeRootId, targetPath, sortMode);
    },
    [activeRootId, loadDirectory, sortMode]
  );

  const handleDeleteEntry = useCallback(
    (entry: FileEntry) => {
      if (!activeRootId || activeRoot?.readonly) return;
      Alert.alert(
        'Eliminar',
        `¿Seguro que quieres eliminar "${entry.name}"? Esta acción no se puede deshacer.`,
        [
          { text: 'Cancelar', style: 'cancel' },
          {
            text: 'Eliminar',
            style: 'destructive',
            onPress: async () => {
              try {
                await api.deleteFile(activeRootId, entry.path);
                Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Success
                ).catch(() => {});
                if (previewEntry?.path === entry.path) {
                  setPreviewEntry(null);
                }
                if (searchQuery.trim()) {
                  const hits = await api.searchFiles(activeRootId, searchQuery.trim());
                  setSearchResults(hits);
                } else {
                  await loadDirectory(activeRootId, currentPath, sortMode);
                }
              } catch (err) {
                Alert.alert(
                  'Error',
                  err instanceof Error ? err.message : 'No se pudo eliminar.'
                );
              }
            },
          },
        ]
      );
    },
    [activeRoot?.readonly, activeRootId, currentPath, loadDirectory, previewEntry?.path, searchQuery, sortMode]
  );

  const handleOpenEntryActions = useCallback(
    (entry: FileEntry) => {
      if (activeRoot?.readonly) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      Alert.alert(entry.name, 'Elige una acción', [
        {
          text: 'Renombrar',
          onPress: () => {
            setPromptTarget(entry);
            setPromptValue(entry.name);
            setPromptMode('rename');
          },
        },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: () => handleDeleteEntry(entry),
        },
        { text: 'Cancelar', style: 'cancel' },
      ]);
    },
    [activeRoot?.readonly, handleDeleteEntry]
  );

  const handleSubmitPrompt = useCallback(async () => {
    if (!activeRootId || !promptMode) return;
    const trimmed = promptValue.trim();
    if (!trimmed) return;
    setPromptBusy(true);
    try {
      if (promptMode === 'mkdir') {
        await api.createFolder(activeRootId, currentPath, trimmed);
      } else if (promptMode === 'rename' && promptTarget) {
        await api.renameFile(activeRootId, promptTarget.path, trimmed);
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
        () => {}
      );
      setPromptMode(null);
      setPromptTarget(null);
      setPromptValue('');
      await loadDirectory(activeRootId, currentPath, sortMode);
    } catch (err) {
      Alert.alert(
        'Error',
        err instanceof Error ? err.message : 'No se pudo completar la operación.'
      );
    } finally {
      setPromptBusy(false);
    }
  }, [activeRootId, currentPath, loadDirectory, promptMode, promptTarget, promptValue, sortMode]);

  const handleSaveToDevice = useCallback(
    async (entry: FileEntry) => {
      if (!activeRootId || savingLocal) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      setSavingLocal(true);
      let tempUri: string | null = null;
      try {
        const rawUrl = buildRawUrl(activeRootId, entry.path, true);
        if (!rawUrl) {
          throw new Error('Servidor no disponible');
        }
        const safeName = entry.name.replace(/[/\\?%*:|"<>]/g, '_');
        const destUri = `${FileSystem.cacheDirectory ?? ''}${Date.now()}-${safeName}`;
        tempUri = destUri;
        const result = await FileSystem.downloadAsync(rawUrl, destUri, {
          headers: authHeaders,
        });
        if (result.status < 200 || result.status >= 300) {
          throw new Error(`Error descargando archivo (HTTP ${result.status})`);
        }
        tempUri = result.uri || destUri;
        const canShare = await Sharing.isAvailableAsync();
        if (canShare) {
          await Sharing.shareAsync(tempUri, {
            mimeType: entry.mime || undefined,
            dialogTitle: `Guardar ${entry.name}`,
          });
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        } else {
          Alert.alert(
            'Compartir no disponible',
            'Este dispositivo no permite compartir archivos. El archivo temporal se eliminará.'
          );
        }
      } catch (err) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        Alert.alert(
          'No se pudo guardar',
          err instanceof Error ? err.message : 'Error descargando el archivo al móvil.'
        );
      } finally {
        if (tempUri) {
          await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
        }
        setSavingLocal(false);
      }
    },
    [activeRootId, authHeaders, buildRawUrl, savingLocal]
  );

  const handleOpenExternal = useCallback(
    async (entry: FileEntry, download = false) => {
      if (!activeRootId) return;
      try {
        const url = await api.getFileRawUrl(activeRootId, entry.path, download);
        await Linking.openURL(url);
      } catch {
        Alert.alert('Error', 'No se pudo abrir el archivo en Safari.');
      }
    },
    [activeRootId]
  );

  const breadcrumbSegments = useMemo(() => {
    if (!currentPath) return [];
    const parts = currentPath.split('/').filter(Boolean);
    return parts.map((label, idx) => ({
      label,
      path: parts.slice(0, idx + 1).join('/'),
    }));
  }, [currentPath]);

  const baseEntries = searchResults !== null ? searchResults : entries;
  const photoCount = useMemo(
    () => baseEntries.filter((e) => e.kind === 'image').length,
    [baseEntries]
  );
  const videoCount = useMemo(
    () => baseEntries.filter((e) => e.kind === 'video').length,
    [baseEntries]
  );
  const displayedEntries = useMemo(
    () =>
      mediaFilter === 'all'
        ? baseEntries
        : baseEntries.filter((e) => e.kind === mediaFilter),
    [baseEntries, mediaFilter]
  );
  const isReadonly = activeRoot?.readonly ?? true;

  const renderGridItem = useCallback(
    ({ item }: { item: FileEntry }) => {
      const meta = getKindMeta(item.kind, theme);
      const ext = !item.is_dir ? getExtension(item.name) : '';
      const thumbUrl =
        item.kind === 'image' && activeRootId
          ? buildRawUrl(activeRootId, item.path)
          : '';

      return (
        <Pressable
          onPress={() => handleOpenEntry(item)}
          onLongPress={() => handleOpenEntryActions(item)}
          style={({ pressed }) => [
            styles.gridItem,
            {
              width: GRID_TILE_WIDTH,
              opacity: pressed ? 0.78 : 1,
              transform: [{ scale: pressed ? 0.96 : 1 }],
            },
          ]}
        >
          <View
            style={[
              styles.gridThumbBox,
              {
                backgroundColor:
                  item.kind === 'image' ? theme.glassFillSubtle : meta.bg,
                borderColor: theme.glassBorderSubtle,
              },
            ]}
          >
            {item.kind === 'image' && thumbUrl ? (
              <Image
                source={{ uri: thumbUrl, headers: authHeaders }}
                style={styles.gridThumbImage}
                resizeMode="cover"
              />
            ) : (
              <>
                <Ionicons name={meta.icon} size={36} color={meta.color} />
                {ext ? (
                  <View
                    style={[
                      styles.extBadge,
                      {
                        backgroundColor: theme.isDark
                          ? 'rgba(14,14,17,0.72)'
                          : 'rgba(255,255,255,0.88)',
                      },
                    ]}
                  >
                    <Text style={[styles.extBadgeText, { color: theme.text }]}>
                      {ext}
                    </Text>
                  </View>
                ) : null}
              </>
            )}
          </View>
          <Text
            style={[styles.gridName, { color: theme.text }]}
            numberOfLines={2}
          >
            {item.name}
          </Text>
          {!item.is_dir ? (
            <Text
              style={[styles.gridMeta, { color: theme.textTertiary }]}
              numberOfLines={1}
            >
              {formatBytes(item.size)}
            </Text>
          ) : null}
        </Pressable>
      );
    },
    [activeRootId, authHeaders, buildRawUrl, handleOpenEntry, handleOpenEntryActions, theme]
  );

  const renderListItem = useCallback(
    ({ item }: { item: FileEntry }) => {
      const meta = getKindMeta(item.kind, theme);
      const thumbUrl =
        item.kind === 'image' && activeRootId
          ? buildRawUrl(activeRootId, item.path)
          : '';

      return (
        <Pressable
          onPress={() => handleOpenEntry(item)}
          onLongPress={() => handleOpenEntryActions(item)}
          style={({ pressed }) => [
            styles.listRow,
            {
              backgroundColor: pressed
                ? theme.glassFillStrong
                : theme.glassFillSubtle,
              borderBottomColor: theme.separator,
            },
          ]}
        >
          <View
            style={[
              styles.listIconBox,
              {
                backgroundColor:
                  item.kind === 'image' ? theme.glassFillSubtle : meta.bg,
                borderColor: theme.glassBorderSubtle,
              },
            ]}
          >
            {item.kind === 'image' && thumbUrl ? (
              <Image
                source={{ uri: thumbUrl, headers: authHeaders }}
                style={styles.listThumbImage}
                resizeMode="cover"
              />
            ) : (
              <Ionicons name={meta.icon} size={22} color={meta.color} />
            )}
          </View>

          <View style={styles.listInfo}>
            <Text
              style={[styles.listName, { color: theme.text }]}
              numberOfLines={1}
            >
              {item.name}
            </Text>
            <Text
              style={[styles.listSub, { color: theme.textTertiary }]}
              numberOfLines={1}
            >
              {item.is_dir
                ? `Carpeta${item.mtime ? ` · ${formatShortDate(item.mtime)}` : ''}`
                : `${formatBytes(item.size)}${
                    item.mtime ? ` · ${formatShortDate(item.mtime)}` : ''
                  }`}
            </Text>
          </View>

          {!isReadonly ? (
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                handleOpenEntryActions(item);
              }}
              hitSlop={10}
              style={styles.listActionBtn}
            >
              <Ionicons
                name="ellipsis-horizontal"
                size={18}
                color={theme.textSecondary}
              />
            </Pressable>
          ) : (
            <Ionicons
              name="chevron-forward"
              size={16}
              color={theme.textTertiary}
            />
          )}
        </Pressable>
      );
    },
    [
      activeRootId,
      authHeaders,
      buildRawUrl,
      handleOpenEntry,
      handleOpenEntryActions,
      isReadonly,
      theme,
    ]
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.modalRoot, { backgroundColor: theme.sheetFill }]}>
        <BlurView
          intensity={theme.sheetBlurIntensity}
          tint={theme.blurTint}
          style={StyleSheet.absoluteFill}
        />

        <View style={[styles.safeArea, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          <View style={styles.sheetGrabberRow}>
            <View style={[styles.sheetGrabber, { backgroundColor: theme.textTertiary }]} />
          </View>
          {/* Header Bar */}
          <View
            style={[
              styles.headerBar,
              { borderBottomColor: theme.separator },
            ]}
          >
            <View style={styles.headerTitleCol}>
              <Text
                style={[styles.headerTitle, { color: theme.text }]}
                numberOfLines={1}
              >
                {deviceName}
              </Text>
              <Text
                style={[styles.headerSubtitle, { color: theme.textTertiary }]}
                numberOfLines={1}
              >
                {activeRoot
                  ? `${activeRoot.label}${activeRoot.readonly ? ' · Solo lectura' : ''}`
                  : 'Archivos'}
              </Text>
            </View>

            <View style={styles.headerActions}>
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setViewMode((m) => (m === 'grid' ? 'list' : 'grid'));
                }}
                style={[
                  styles.iconCircleBtn,
                  {
                    backgroundColor: theme.glassFillSubtle,
                    borderColor: theme.glassBorder,
                  },
                ]}
              >
                <Ionicons
                  name={viewMode === 'grid' ? 'list-outline' : 'grid-outline'}
                  size={18}
                  color={theme.text}
                />
              </Pressable>

              {!isReadonly && activeRootId ? (
                <Pressable
                  onPress={() => {
                    Haptics.impactAsync(
                      Haptics.ImpactFeedbackStyle.Light
                    ).catch(() => {});
                    setPromptTarget(null);
                    setPromptValue('');
                    setPromptMode('mkdir');
                  }}
                  style={[
                    styles.iconCircleBtn,
                    {
                      backgroundColor: theme.accentSoft,
                      borderColor: theme.accentBorder,
                    },
                  ]}
                >
                  <Ionicons name="add" size={20} color={theme.accent} />
                </Pressable>
              ) : null}

              <Pressable
                onPress={onClose}
                style={[
                  styles.iconCircleBtn,
                  {
                    backgroundColor: theme.glassFillSubtle,
                    borderColor: theme.glassBorder,
                  },
                ]}
              >
                <Ionicons name="close" size={18} color={theme.text} />
              </Pressable>
            </View>
          </View>

          {/* Device Roots Pill Bar */}
          {roots.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.rootsRow}
              style={styles.rootsScroll}
            >
              {roots.map((root) => {
                const active = root.id === activeRootId;
                return (
                  <Pressable
                    key={root.id}
                    onPress={() => handleSelectRoot(root)}
                    style={[
                      styles.rootPill,
                      {
                        backgroundColor: active
                          ? theme.accentSoft
                          : theme.glassFillSubtle,
                        borderColor: active
                          ? theme.accentBorder
                          : theme.glassBorder,
                        opacity: root.available ? 1 : 0.55,
                      },
                    ]}
                  >
                    <Ionicons
                      name={root.readonly ? 'lock-closed-outline' : 'folder-outline'}
                      size={13}
                      color={active ? theme.accent : theme.textSecondary}
                    />
                    <Text
                      style={[
                        styles.rootPillText,
                        { color: active ? theme.accent : theme.textSecondary },
                      ]}
                    >
                      {root.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {/* Instant Search Bar */}
          <View style={styles.searchWrap}>
            <View
              style={[
                styles.searchBox,
                {
                  backgroundColor: theme.inputFill,
                  borderColor: theme.glassBorder,
                },
              ]}
            >
              <Ionicons
                name="search"
                size={16}
                color={theme.textTertiary}
              />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={`Buscar en ${activeRoot?.label ?? 'archivos'}...`}
                placeholderTextColor={theme.textTertiary}
                style={[styles.searchInput, { color: theme.text }]}
                returnKeyType="search"
                autoCorrect={false}
                autoCapitalize="none"
              />
              {searching ? (
                <ActivityIndicator size="small" color={theme.accent} />
              ) : searchQuery.length > 0 ? (
                <Pressable
                  onPress={() => setSearchQuery('')}
                  hitSlop={8}
                >
                  <Ionicons
                    name="close-circle"
                    size={17}
                    color={theme.textTertiary}
                  />
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* Media Filter Pills */}
          <View style={styles.mediaFilterRow}>
            {(
              [
                { key: 'all', label: 'Todo', icon: 'apps-outline' as const, count: baseEntries.length },
                { key: 'image', label: 'Fotos', icon: 'image-outline' as const, count: photoCount },
                { key: 'video', label: 'Vídeos', icon: 'videocam-outline' as const, count: videoCount },
              ] as const
            ).map((opt) => {
              const active = mediaFilter === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setMediaFilter(opt.key);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[
                    styles.mediaFilterPill,
                    {
                      backgroundColor: active
                        ? theme.accentSoft
                        : theme.glassFillSubtle,
                      borderColor: active
                        ? theme.accentBorder
                        : theme.glassBorder,
                    },
                  ]}
                >
                  <Ionicons
                    name={opt.icon}
                    size={13}
                    color={active ? theme.accent : theme.textSecondary}
                  />
                  <Text
                    style={[
                      styles.mediaFilterText,
                      { color: active ? theme.accent : theme.textSecondary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                  <Text
                    style={[
                      styles.mediaFilterCount,
                      { color: active ? theme.accent : theme.textTertiary },
                    ]}
                  >
                    {opt.count}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Breadcrumb + Sort Bar */}
          {searchResults === null ? (
            <View style={styles.breadcrumbBar}>
              {currentPath ? (
                <Pressable
                  onPress={() => handleNavigateBreadcrumb(parentPath ?? '')}
                  style={[
                    styles.backBtn,
                    {
                      backgroundColor: theme.glassFillSubtle,
                      borderColor: theme.glassBorder,
                    },
                  ]}
                >
                  <Ionicons name="arrow-back" size={15} color={theme.text} />
                </Pressable>
              ) : null}

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.breadcrumbScroll}
                style={{ flex: 1 }}
              >
                <Pressable onPress={() => handleNavigateBreadcrumb('')}>
                  <Text
                    style={[
                      styles.crumbText,
                      {
                        color:
                          breadcrumbSegments.length === 0
                            ? theme.text
                            : theme.textSecondary,
                      },
                    ]}
                  >
                    Raíz
                  </Text>
                </Pressable>
                {breadcrumbSegments.map((seg, idx) => {
                  const isLast = idx === breadcrumbSegments.length - 1;
                  return (
                    <React.Fragment key={seg.path}>
                      <Ionicons
                        name="chevron-forward"
                        size={13}
                        color={theme.textTertiary}
                      />
                      <Pressable
                        onPress={() => handleNavigateBreadcrumb(seg.path)}
                      >
                        <Text
                          style={[
                            styles.crumbText,
                            {
                              color: isLast ? theme.accent : theme.textSecondary,
                            },
                          ]}
                        >
                          {seg.label}
                        </Text>
                      </Pressable>
                    </React.Fragment>
                  );
                })}
              </ScrollView>

              <Pressable
                onPress={handleCycleSort}
                style={[
                  styles.sortPill,
                  {
                    backgroundColor: theme.glassFillSubtle,
                    borderColor: theme.glassBorder,
                  },
                ]}
              >
                <Ionicons
                  name="swap-vertical-outline"
                  size={13}
                  color={theme.textSecondary}
                />
                <Text style={[styles.sortText, { color: theme.textSecondary }]}>
                  {sortMode === 'name'
                    ? 'Nombre'
                    : sortMode === 'date'
                      ? 'Fecha'
                      : 'Tamaño'}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.breadcrumbBar}>
              <Text style={[styles.searchCountText, { color: theme.textSecondary }]}>
                {searchResults.length}{' '}
                {searchResults.length === 1 ? 'resultado' : 'resultados'} para &ldquo;
                {searchQuery.trim()}&rdquo;
              </Text>
            </View>
          )}

          {/* Error Banner */}
          {error ? (
            <View
              style={[
                styles.errorBanner,
                {
                  backgroundColor: theme.dangerSoft,
                  borderColor: theme.danger,
                },
              ]}
            >
              <Ionicons name="alert-circle" size={16} color={theme.danger} />
              <Text style={[styles.errorText, { color: theme.text }]}>
                {error}
              </Text>
            </View>
          ) : null}

          {/* File List / Grid */}
          {loadingRoots || loadingFiles ? (
            <View style={styles.centerState}>
              <ActivityIndicator size="large" color={theme.accent} />
            </View>
          ) : displayedEntries.length === 0 ? (
            <View style={styles.centerState}>
              <Ionicons
                name="folder-open-outline"
                size={44}
                color={theme.textTertiary}
              />
              <Text style={[styles.emptyTitle, { color: theme.textSecondary }]}>
                {mediaFilter === 'image'
                  ? 'No hay fotos aquí'
                  : mediaFilter === 'video'
                    ? 'No hay vídeos aquí'
                    : searchResults !== null
                      ? 'Sin resultados'
                      : 'Carpeta vacía'}
              </Text>
            </View>
          ) : viewMode === 'grid' ? (
            <FlatList
              key="grid"
              data={displayedEntries}
              keyExtractor={(item) => item.path}
              numColumns={3}
              renderItem={renderGridItem}
              columnWrapperStyle={styles.gridRow}
              contentContainerStyle={styles.gridContent}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => {
                    if (activeRootId) {
                      loadDirectory(activeRootId, currentPath, sortMode, true);
                    }
                  }}
                  tintColor={theme.accent}
                />
              }
            />
          ) : (
            <FlatList
              key="list"
              data={displayedEntries}
              keyExtractor={(item) => item.path}
              renderItem={renderListItem}
              contentContainerStyle={styles.listContent}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => {
                    if (activeRootId) {
                      loadDirectory(activeRootId, currentPath, sortMode, true);
                    }
                  }}
                  tintColor={theme.accent}
                />
              }
            />
          )}
        </View>

        {/* Inline File Preview Sheet */}
        {previewEntry ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              styles.previewOverlay,
              { backgroundColor: theme.sheetFill },
            ]}
          >
            <View style={[styles.safeArea, { paddingBottom: Math.max(insets.bottom, 14) }]}>
              <View style={styles.sheetGrabberRow}>
                <View style={[styles.sheetGrabber, { backgroundColor: theme.textTertiary }]} />
              </View>
              <View
                style={[
                  styles.headerBar,
                  { borderBottomColor: theme.separator },
                ]}
              >
                <View style={styles.headerTitleCol}>
                  <Text
                    style={[styles.headerTitle, { color: theme.text }]}
                    numberOfLines={1}
                  >
                    {previewEntry.name}
                  </Text>
                  <Text
                    style={[
                      styles.headerSubtitle,
                      { color: theme.textTertiary },
                    ]}
                  >
                    {formatBytes(previewEntry.size)}
                    {previewEntry.mtime
                      ? ` · ${formatShortDate(previewEntry.mtime)}`
                      : ''}
                  </Text>
                </View>

                <View style={styles.headerActions}>
                  <Pressable
                    onPress={() => handleSaveToDevice(previewEntry)}
                    disabled={savingLocal}
                    style={[
                      styles.saveLocalPill,
                      {
                        backgroundColor: theme.accentSoft,
                        borderColor: theme.accentBorder,
                        opacity: savingLocal ? 0.65 : 1,
                      },
                    ]}
                  >
                    {savingLocal ? (
                      <ActivityIndicator size="small" color={theme.accent} />
                    ) : (
                      <Ionicons
                        name="download-outline"
                        size={16}
                        color={theme.accent}
                      />
                    )}
                    <Text style={[styles.saveLocalText, { color: theme.accent }]}>
                      {savingLocal ? 'Guardando…' : 'Guardar'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setPreviewEntry(null)}
                    style={[
                      styles.iconCircleBtn,
                      {
                        backgroundColor: theme.glassFillSubtle,
                        borderColor: theme.glassBorder,
                      },
                    ]}
                  >
                    <Ionicons name="close" size={18} color={theme.text} />
                  </Pressable>
                </View>
              </View>

              {previewEntry.kind === 'image' && activeRootId ? (
                <View style={styles.imagePreviewWrap}>
                  <ScrollView
                    style={styles.zoomScroll}
                    contentContainerStyle={styles.zoomScrollContent}
                    maximumZoomScale={5}
                    minimumZoomScale={1}
                    bouncesZoom
                    centerContent
                    showsHorizontalScrollIndicator={false}
                    showsVerticalScrollIndicator={false}
                  >
                    <Image
                      source={{
                        uri: buildRawUrl(activeRootId, previewEntry.path),
                        headers: authHeaders,
                      }}
                      style={styles.imagePreview}
                      resizeMode="contain"
                    />
                  </ScrollView>
                  <Text style={[styles.zoomHint, { color: theme.textTertiary }]}>
                    Pellizca para hacer zoom · Pulsa Guardar para bajarlo al móvil
                  </Text>
                </View>
              ) : previewEntry.kind === 'video' && activeRootId ? (
                <View style={styles.imagePreviewWrap}>
                  <VideoPreviewPlayer
                    rootId={activeRootId}
                    path={previewEntry.path}
                    serverUrl={serverUrl}
                    onSave={() => handleSaveToDevice(previewEntry)}
                  />
                  <Text style={[styles.zoomHint, { color: theme.textTertiary }]}>
                    Pantalla completa en controles · Compatible con MP4, MKV, AVI y WebM
                  </Text>
                </View>
              ) : previewEntry.kind === 'text' ? (
                loadingPreview ? (
                  <View style={styles.centerState}>
                    <ActivityIndicator size="large" color={theme.accent} />
                  </View>
                ) : previewError ? (
                  <View style={styles.centerState}>
                    <Text style={[styles.emptyTitle, { color: theme.danger }]}>
                      {previewError}
                    </Text>
                  </View>
                ) : (
                  <ScrollView
                    style={styles.textPreviewScroll}
                    contentContainerStyle={styles.textPreviewContent}
                  >
                    {previewText?.truncated ? (
                      <Text
                        style={[
                          styles.truncatedNotice,
                          { color: theme.gruvYellow },
                        ]}
                      >
                        Vista previa truncada a 256 KB
                      </Text>
                    ) : null}
                    <Text
                      selectable
                      style={[styles.codeText, { color: theme.text }]}
                    >
                      {previewText?.content ?? ''}
                    </Text>
                  </ScrollView>
                )
              ) : (
                <View style={styles.fileCardCenter}>
                  <View
                    style={[
                      styles.fileInfoCard,
                      {
                        backgroundColor: theme.glassFill,
                        borderColor: theme.glassBorder,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.fileInfoIcon,
                        {
                          backgroundColor: getKindMeta(previewEntry.kind, theme)
                            .bg,
                        },
                      ]}
                    >
                      <Ionicons
                        name={getKindMeta(previewEntry.kind, theme).icon}
                        size={42}
                        color={getKindMeta(previewEntry.kind, theme).color}
                      />
                    </View>
                    <Text
                      style={[styles.fileInfoName, { color: theme.text }]}
                      numberOfLines={2}
                    >
                      {previewEntry.name}
                    </Text>
                    <Text
                      style={[
                        styles.fileInfoMeta,
                        { color: theme.textSecondary },
                      ]}
                    >
                      {formatBytes(previewEntry.size)} ·{' '}
                      {previewEntry.mime || 'Archivo'}
                    </Text>

                    <Pressable
                      onPress={() => handleSaveToDevice(previewEntry)}
                      disabled={savingLocal}
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        {
                          backgroundColor: theme.accent,
                          opacity: savingLocal ? 0.6 : pressed ? 0.85 : 1,
                        },
                      ]}
                    >
                      {savingLocal ? (
                        <ActivityIndicator size="small" color={theme.accentText} />
                      ) : (
                        <Ionicons
                          name="download-outline"
                          size={18}
                          color={theme.accentText}
                        />
                      )}
                      <Text
                        style={[
                          styles.primaryBtnText,
                          { color: theme.accentText },
                        ]}
                      >
                        {savingLocal ? 'Descargando…' : 'Guardar en el móvil'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          </View>
        ) : null}

        {/* Create Folder / Rename Prompt Overlay */}
        {promptMode ? (
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={[
              StyleSheet.absoluteFill,
              styles.promptBackdrop,
              { backgroundColor: theme.sheetBackdrop },
            ]}
          >
            <View
              style={[
                styles.promptCard,
                {
                  backgroundColor: theme.sheetFill,
                  borderColor: theme.glassBorderStrong,
                },
              ]}
            >
              <Text style={[styles.promptTitle, { color: theme.text }]}>
                {promptMode === 'mkdir' ? 'Nueva carpeta' : 'Renombrar'}
              </Text>
              <TextInput
                value={promptValue}
                onChangeText={setPromptValue}
                placeholder={
                  promptMode === 'mkdir'
                    ? 'Nombre de la carpeta'
                    : 'Nuevo nombre'
                }
                placeholderTextColor={theme.textTertiary}
                autoFocus
                style={[
                  styles.promptInput,
                  {
                    backgroundColor: theme.inputFill,
                    borderColor: theme.glassBorder,
                    color: theme.text,
                  },
                ]}
                onSubmitEditing={handleSubmitPrompt}
              />
              <View style={styles.promptActions}>
                <Pressable
                  onPress={() => {
                    setPromptMode(null);
                    setPromptTarget(null);
                  }}
                  style={[
                    styles.promptBtn,
                    { backgroundColor: theme.glassFillSubtle },
                  ]}
                >
                  <Text
                    style={[styles.promptBtnText, { color: theme.textSecondary }]}
                  >
                    Cancelar
                  </Text>
                </Pressable>
                <Pressable
                  onPress={handleSubmitPrompt}
                  disabled={promptBusy || !promptValue.trim()}
                  style={[
                    styles.promptBtn,
                    {
                      backgroundColor: theme.accent,
                      opacity: promptBusy || !promptValue.trim() ? 0.5 : 1,
                    },
                  ]}
                >
                  {promptBusy ? (
                    <ActivityIndicator size="small" color={theme.accentText} />
                  ) : (
                    <Text
                      style={[
                        styles.promptBtnText,
                        { color: theme.accentText },
                      ]}
                    >
                      Guardar
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  sheetGrabberRow: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 2,
  },
  sheetGrabber: {
    width: 38,
    height: 4,
    borderRadius: 999,
    opacity: 0.45,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  headerTitleCol: {
    flex: 1,
    minWidth: 0,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconCircleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rootsScroll: {
    flexGrow: 0,
    flexShrink: 0,
    minHeight: 48,
  },
  rootsRow: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
    gap: 8,
    alignItems: 'center',
  },
  rootPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  rootPillText: {
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '600',
  },
  searchWrap: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  mediaFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  mediaFilterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  mediaFilterText: {
    fontSize: 12,
    fontWeight: '600',
  },
  mediaFilterCount: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  breadcrumbBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 8,
  },
  backBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  breadcrumbScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingRight: 8,
  },
  crumbText: {
    fontSize: 13,
    fontWeight: '600',
  },
  sortPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  sortText: {
    fontSize: 11,
    fontWeight: '600',
  },
  searchCountText: {
    fontSize: 12,
    fontWeight: '600',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingBottom: 40,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  gridContent: {
    paddingHorizontal: GRID_HORIZONTAL_PADDING,
    paddingTop: 6,
    paddingBottom: 32,
    gap: 14,
  },
  gridRow: {
    gap: GRID_GAP,
  },
  gridItem: {
    alignItems: 'center',
  },
  gridThumbBox: {
    width: GRID_TILE_WIDTH,
    height: GRID_TILE_WIDTH,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  gridThumbImage: {
    width: '100%',
    height: '100%',
  },
  extBadge: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 5,
  },
  extBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  gridName: {
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 15,
  },
  gridMeta: {
    fontSize: 10,
    fontWeight: '500',
    marginTop: 2,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 32,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    marginBottom: 4,
  },
  listIconBox: {
    width: 42,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  listThumbImage: {
    width: '100%',
    height: '100%',
  },
  listInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  listName: {
    fontSize: 15,
    fontWeight: '600',
  },
  listSub: {
    fontSize: 12,
    fontWeight: '500',
  },
  listActionBtn: {
    padding: 6,
  },
  previewOverlay: {
    zIndex: 20,
  },
  imagePreviewWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    gap: 10,
  },
  zoomScroll: {
    flex: 1,
    width: '100%',
  },
  zoomScrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imagePreview: {
    width: SCREEN_WIDTH - 24,
    height: Math.round(Dimensions.get('window').height * 0.68),
    borderRadius: 14,
  },
  videoPreviewWrap: {
    flex: 1,
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#000000',
    position: 'relative',
  },
  videoPreview: {
    width: '100%',
    height: '100%',
  },
  videoModePill: {
    position: 'absolute',
    top: 12,
    left: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  videoModeText: {
    color: '#F5F5F7',
    fontSize: 11,
    fontWeight: '600',
  },
  videoOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 10,
    backgroundColor: 'rgba(0,0,0,0.78)',
  },
  videoOverlayText: {
    color: '#E5E5EA',
    fontSize: 13,
    fontWeight: '500',
    textAlign: 'center',
  },
  videoOverlayTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  videoOverlaySub: {
    color: '#AEAEB2',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
  },
  videoOverlayActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 6,
  },
  videoActionBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
  },
  videoActionBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  zoomHint: {
    fontSize: 12,
    fontWeight: '500',
    textAlign: 'center',
    paddingBottom: 6,
  },
  saveLocalPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
  },
  saveLocalText: {
    fontSize: 13,
    fontWeight: '700',
  },
  textPreviewScroll: {
    flex: 1,
  },
  textPreviewContent: {
    padding: 16,
    paddingBottom: 40,
  },
  truncatedNotice: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 10,
  },
  codeText: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 12,
    lineHeight: 18,
  },
  fileCardCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  fileInfoCard: {
    width: '100%',
    borderRadius: 22,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 10,
  },
  fileInfoIcon: {
    width: 80,
    height: 80,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  fileInfoName: {
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  fileInfoMeta: {
    fontSize: 13,
    fontWeight: '500',
    marginBottom: 8,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderRadius: 14,
    width: '100%',
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  promptBackdrop: {
    zIndex: 30,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  promptCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  promptTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  promptInput: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  promptActions: {
    flexDirection: 'row',
    gap: 10,
  },
  promptBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
