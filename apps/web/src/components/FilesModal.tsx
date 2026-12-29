import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Archive,
  ArrowLeft,
  ChevronRight,
  Download,
  File,
  FileCode2,
  FileText,
  Film,
  Folder,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Lock,
  Music,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  api,
  ApiError,
  type FileEntry,
  type FileKind,
  type FileRoot,
  type FileSort,
  type FileTextResponse,
} from '../lib/api';

interface FilesModalProps {
  deviceId: string;
  deviceName: string;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val < 10 && idx > 0 ? val.toFixed(1) : Math.round(val)} ${units[idx]}`;
}

function formatDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toUpperCase().slice(0, 6);
}

function FileTypeIcon({ kind, className = 'h-5 w-5' }: { kind: FileKind; className?: string }) {
  switch (kind) {
    case 'folder':
      return <Folder className={`${className} text-[#FE8019]`} />;
    case 'image':
      return <ImageIcon className={`${className} text-[#83A598]`} />;
    case 'video':
      return <Film className={`${className} text-[#D3869B]`} />;
    case 'audio':
      return <Music className={`${className} text-[#B8BB26]`} />;
    case 'pdf':
      return <FileText className={`${className} text-[#FB4934]`} />;
    case 'text':
      return <FileCode2 className={`${className} text-[#FABD2F]`} />;
    case 'archive':
      return <Archive className={`${className} text-[#8EC07C]`} />;
    default:
      return <File className={`${className} text-[#A89984]`} />;
  }
}

export function FilesModal({ deviceId, deviceName, onClose }: FilesModalProps) {
  const [roots, setRoots] = useState<FileRoot[]>([]);
  const [rootsLoading, setRootsLoading] = useState(true);
  const [activeRootId, setActiveRootId] = useState<string | null>(null);
  const [currentPath, setCurrentPath] = useState('');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [isReadonly, setIsReadonly] = useState(true);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [sort, setSort] = useState<FileSort>('date');

  // Search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FileEntry[] | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);

  // Actions
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingEntry, setRenamingEntry] = useState<FileEntry | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Inline preview
  const [previewEntry, setPreviewEntry] = useState<FileEntry | null>(null);
  const [textPreview, setTextPreview] = useState<FileTextResponse | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeRoot = roots.find((r) => r.id === activeRootId) ?? null;

  // Close on Escape
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (previewEntry) {
          setPreviewEntry(null);
        } else if (renamingEntry) {
          setRenamingEntry(null);
        } else if (creatingFolder) {
          setCreatingFolder(false);
        } else {
          onClose();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, previewEntry, renamingEntry, creatingFolder]);

  // Load device roots
  useEffect(() => {
    let cancelled = false;
    setRootsLoading(true);
    setError(null);
    api
      .getFileRoots(deviceId)
      .then((list) => {
        if (cancelled) return;
        setRoots(list);
        const preferred = list.find((r) => r.available) ?? list[0] ?? null;
        setActiveRootId(preferred?.id ?? null);
        setCurrentPath('');
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : 'No se pudieron cargar las carpetas del dispositivo.');
      })
      .finally(() => {
        if (!cancelled) setRootsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [deviceId]);

  const loadDirectory = useCallback(
    async (rootId: string, relPath: string, sortBy: FileSort) => {
      setListLoading(true);
      setError(null);
      try {
        const res = await api.listFiles(rootId, relPath, sortBy);
        setEntries(res.entries ?? []);
        setParentPath(res.parent ?? null);
        setIsReadonly(Boolean(res.readonly));
      } catch (err) {
        setEntries([]);
        setError(err instanceof ApiError ? err.message : 'No se pudo listar el directorio.');
      } finally {
        setListLoading(false);
      }
    },
    []
  );

  // Load directory whenever root, path, or sort changes
  useEffect(() => {
    if (!activeRootId) return;
    void loadDirectory(activeRootId, currentPath, sort);
  }, [activeRootId, currentPath, sort, loadDirectory]);

  // Debounced server-side search
  useEffect(() => {
    const q = searchQuery.trim();
    if (!activeRootId || !q) {
      setSearchResults(null);
      setSearchLoading(false);
      return;
    }

    let cancelled = false;
    setSearchLoading(true);
    const timer = window.setTimeout(() => {
      api
        .searchFiles(activeRootId, q)
        .then((hits) => {
          if (!cancelled) setSearchResults(hits);
        })
        .catch((err) => {
          if (!cancelled) {
            setError(err instanceof ApiError ? err.message : 'Error en la búsqueda.');
          }
        })
        .finally(() => {
          if (!cancelled) setSearchLoading(false);
        });
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeRootId, searchQuery]);

  // Load text content when previewing a text file
  useEffect(() => {
    if (!previewEntry || !activeRootId || previewEntry.kind !== 'text') {
      setTextPreview(null);
      setTextError(null);
      setTextLoading(false);
      return;
    }

    let cancelled = false;
    setTextLoading(true);
    setTextError(null);
    api
      .getFileText(activeRootId, previewEntry.path)
      .then((res) => {
        if (!cancelled) setTextPreview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setTextError(err instanceof ApiError ? err.message : 'No se pudo leer el archivo de texto.');
        }
      })
      .finally(() => {
        if (!cancelled) setTextLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [previewEntry, activeRootId]);

  function handleSelectRoot(rootId: string) {
    if (rootId === activeRootId) return;
    setActiveRootId(rootId);
    setCurrentPath('');
    setSearchQuery('');
    setSearchResults(null);
    setPreviewEntry(null);
    setCreatingFolder(false);
    setRenamingEntry(null);
  }

  function handleOpenEntry(entry: FileEntry) {
    if (entry.is_dir) {
      setCurrentPath(entry.path);
      setSearchQuery('');
      setSearchResults(null);
      setPreviewEntry(null);
    } else {
      setPreviewEntry(entry);
    }
  }

  async function handleCreateFolder(e: FormEvent) {
    e.preventDefault();
    if (!activeRootId || !newFolderName.trim() || isReadonly) return;
    setActionBusy(true);
    setError(null);
    try {
      await api.createFolder(activeRootId, currentPath, newFolderName.trim());
      setNewFolderName('');
      setCreatingFolder(false);
      await loadDirectory(activeRootId, currentPath, sort);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo crear la carpeta.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleRenameSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeRootId || !renamingEntry || !renameValue.trim() || isReadonly) return;
    setActionBusy(true);
    setError(null);
    try {
      await api.renameFile(activeRootId, renamingEntry.path, renameValue.trim());
      if (previewEntry?.path === renamingEntry.path) {
        setPreviewEntry(null);
      }
      setRenamingEntry(null);
      setRenameValue('');
      await loadDirectory(activeRootId, currentPath, sort);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo renombrar el elemento.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleDelete(entry: FileEntry) {
    if (!activeRootId || isReadonly) return;
    const confirmed = window.confirm(
      `¿Eliminar ${entry.is_dir ? 'la carpeta' : 'el archivo'} "${entry.name}"? Esta acción no se puede deshacer.`
    );
    if (!confirmed) return;

    setActionBusy(true);
    setError(null);
    try {
      await api.deleteFile(activeRootId, entry.path);
      if (previewEntry?.path === entry.path) {
        setPreviewEntry(null);
      }
      await loadDirectory(activeRootId, currentPath, sort);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar el elemento.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleUploadFiles(files: FileList | null) {
    if (!files || files.length === 0 || !activeRootId || isReadonly) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        await api.uploadFile(activeRootId, currentPath, file);
      }
      await loadDirectory(activeRootId, currentPath, sort);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo subir el archivo.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  const displayedEntries = searchResults !== null ? searchResults : entries;
  const breadcrumbs = currentPath ? currentPath.split('/').filter(Boolean) : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={`Archivos de ${deviceName}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-[#1B1B1F] text-[#EBDBB2] shadow-2xl">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#222227] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FE8019]/15 text-[#FE8019]">
              <HardDrive className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-[#EBDBB2] sm:text-base">
                {deviceName} · Archivos
              </h2>
              <p className="truncate text-[11px] text-[#A89984]">
                {activeRoot ? activeRoot.label : 'Explorador privado'}
                {isReadonly && activeRoot ? ' · Solo lectura' : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* View Mode Toggle */}
            <div className="inline-flex rounded-xl border border-white/10 bg-[#161619] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`rounded-lg p-1.5 transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-[#FE8019] text-[#1D2021]'
                    : 'text-[#A89984] hover:text-[#EBDBB2]'
                }`}
                title="Vista cuadrícula"
                aria-label="Vista cuadrícula"
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`rounded-lg p-1.5 transition-colors ${
                  viewMode === 'list'
                    ? 'bg-[#FE8019] text-[#1D2021]'
                    : 'text-[#A89984] hover:text-[#EBDBB2]'
                }`}
                title="Vista lista"
                aria-label="Vista lista"
              >
                <List className="h-4 w-4" />
              </button>
            </div>

            {/* Sort selector */}
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as FileSort)}
              className="rounded-xl border border-white/10 bg-[#161619] px-2.5 py-1.5 text-xs text-[#EBDBB2] outline-none focus:border-[#FE8019]"
              aria-label="Ordenar por"
            >
              <option value="name">Nombre</option>
              <option value="date">Fecha</option>
              <option value="size">Tamaño</option>
            </select>

            {!isReadonly && activeRootId && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingFolder((v) => !v);
                    setNewFolderName('');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-[#EBDBB2] transition-colors hover:border-[#FE8019]/50 hover:bg-[#FE8019]/15"
                  title="Nueva carpeta"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-[#FE8019]" />
                  <span className="hidden sm:inline">Carpeta</span>
                </button>

                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#FE8019] px-3 py-1.5 text-xs font-semibold text-[#1D2021] transition-opacity hover:opacity-90 disabled:opacity-50"
                  title="Subir archivos"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploading ? 'Subiendo…' : 'Subir'}</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleUploadFiles(e.target.files)}
                />
              </>
            )}

            <button
              type="button"
              onClick={() => activeRootId && void loadDirectory(activeRootId, currentPath, sort)}
              className="rounded-xl p-1.5 text-[#A89984] transition-colors hover:bg-white/10 hover:text-[#EBDBB2]"
              title="Recargar"
              aria-label="Recargar"
            >
              <RefreshCw className={`h-4 w-4 ${listLoading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-1.5 text-[#A89984] transition-colors hover:bg-white/10 hover:text-white"
              aria-label="Cerrar archivos"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Roots Switcher + Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#1F1F24] px-4 py-2.5 sm:px-5">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {rootsLoading ? (
              <span className="text-xs text-[#A89984]">Cargando ubicaciones…</span>
            ) : roots.length === 0 ? (
              <span className="text-xs text-[#A89984]">Sin ubicaciones configuradas para este equipo.</span>
            ) : (
              roots.map((root) => {
                const active = root.id === activeRootId;
                return (
                  <button
                    key={root.id}
                    type="button"
                    disabled={!root.available}
                    onClick={() => handleSelectRoot(root.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#FE8019] text-[#1D2021]'
                        : root.available
                          ? 'bg-white/5 text-[#EBDBB2] hover:bg-white/10'
                          : 'cursor-not-allowed bg-white/5 text-[#A89984]/50'
                    }`}
                    title={!root.available ? 'Ruta no disponible en el servidor' : root.label}
                  >
                    <span>{root.label}</span>
                    {root.readonly && <Lock className="h-3 w-3 opacity-75" />}
                  </button>
                );
              })
            )}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A89984]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={activeRoot ? `Buscar en ${activeRoot.label}…` : 'Buscar…'}
              className="w-full rounded-xl border border-white/10 bg-[#141418] py-1.5 pl-8 pr-7 text-xs text-[#EBDBB2] placeholder-[#A89984]/70 outline-none focus:border-[#FE8019]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#A89984] hover:text-white"
                aria-label="Limpiar búsqueda"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Breadcrumbs */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-white/10 bg-[#19191D] px-4 py-2 text-xs sm:px-5">
          {currentPath && (
            <button
              type="button"
              onClick={() => setCurrentPath(parentPath ?? '')}
              className="mr-1 inline-flex items-center gap-1 rounded-lg bg-white/5 px-2 py-1 text-[#EBDBB2] hover:bg-white/10"
              title="Subir un nivel"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setCurrentPath('');
              setSearchQuery('');
            }}
            className={`rounded-md px-1.5 py-0.5 font-medium transition-colors ${
              !currentPath ? 'text-[#FE8019]' : 'text-[#A89984] hover:text-[#EBDBB2]'
            }`}
          >
            {activeRoot?.label ?? 'Raíz'}
          </button>
          {breadcrumbs.map((segment, index) => {
            const targetPath = breadcrumbs.slice(0, index + 1).join('/');
            const isLast = index === breadcrumbs.length - 1;
            return (
              <div key={targetPath} className="flex shrink-0 items-center gap-1">
                <ChevronRight className="h-3.5 w-3.5 text-[#A89984]/60" />
                <button
                  type="button"
                  onClick={() => {
                    setCurrentPath(targetPath);
                    setSearchQuery('');
                  }}
                  className={`rounded-md px-1.5 py-0.5 font-medium transition-colors ${
                    isLast ? 'text-[#FE8019]' : 'text-[#A89984] hover:text-[#EBDBB2]'
                  }`}
                >
                  {segment}
                </button>
              </div>
            );
          })}
          {searchResults !== null && (
            <span className="ml-auto shrink-0 rounded-full bg-[#FE8019]/15 px-2.5 py-0.5 text-[11px] font-medium text-[#FE8019]">
              {searchLoading ? 'Buscando…' : `${searchResults.length} resultados`}
            </span>
          )}
        </div>

        {/* Inline Forms (New Folder / Rename) & Errors */}
        {creatingFolder && !isReadonly && (
          <form
            onSubmit={handleCreateFolder}
            className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-[#232329] px-4 py-2.5 sm:px-5"
          >
            <FolderPlus className="h-4 w-4 text-[#FE8019]" />
            <input
              type="text"
              required
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Nombre de la nueva carpeta"
              className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#141418] px-3 py-1.5 text-xs text-[#EBDBB2] outline-none focus:border-[#FE8019]"
            />
            <button
              type="submit"
              disabled={actionBusy}
              className="rounded-lg bg-[#FE8019] px-3 py-1.5 text-xs font-semibold text-[#1D2021] disabled:opacity-50"
            >
              Crear
            </button>
            <button
              type="button"
              onClick={() => setCreatingFolder(false)}
              className="rounded-lg bg-white/5 px-3 py-1.5 text-xs text-[#A89984] hover:text-white"
            >
              Cancelar
            </button>
          </form>
        )}

        {renamingEntry && !isReadonly && (
          <form
            onSubmit={handleRenameSubmit}
            className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-[#232329] px-4 py-2.5 sm:px-5"
          >
            <Pencil className="h-4 w-4 text-[#FE8019]" />
            <span className="text-xs text-[#A89984]">Renombrar:</span>
            <input
              type="text"
              required
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#141418] px-3 py-1.5 text-xs text-[#EBDBB2] outline-none focus:border-[#FE8019]"
            />
            <button
              type="submit"
              disabled={actionBusy}
              className="rounded-lg bg-[#FE8019] px-3 py-1.5 text-xs font-semibold text-[#1D2021] disabled:opacity-50"
            >
              Guardar
            </button>
            <button
              type="button"
              onClick={() => setRenamingEntry(null)}
              className="rounded-lg bg-white/5 px-3 py-1.5 text-xs text-[#A89984] hover:text-white"
            >
              Cancelar
            </button>
          </form>
        )}

        {error && (
          <div className="border-b border-[#FB4934]/30 bg-[#FB4934]/12 px-4 py-2 text-xs text-[#FB4934] sm:px-5">
            {error}
          </div>
        )}

        {/* Main Content Area: Files List/Grid + Optional Preview Pane */}
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* File Browser */}
          <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
            {listLoading && displayedEntries.length === 0 ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-32 animate-pulse rounded-2xl bg-white/5" />
                ))}
              </div>
            ) : displayedEntries.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center py-12 text-center">
                <Folder className="mb-3 h-10 w-10 text-[#A89984]/40" />
                <p className="text-sm font-medium text-[#EBDBB2]">
                  {searchResults !== null ? 'Sin coincidencias' : 'Carpeta vacía'}
                </p>
                <p className="mt-1 text-xs text-[#A89984]">
                  {searchResults !== null
                    ? `No se encontró "${searchQuery}" en ${activeRoot?.label ?? 'esta ubicación'}.`
                    : isReadonly
                      ? 'Esta ubicación es de solo lectura.'
                      : 'Crea una carpeta o sube archivos desde la barra superior.'}
                </p>
              </div>
            ) : viewMode === 'grid' ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {displayedEntries.map((entry) => {
                  const isSelected = previewEntry?.path === entry.path;
                  const ext = getExtension(entry.name);
                  return (
                    <div
                      key={entry.path}
                      role="button"
                      tabIndex={0}
                      onClick={() => handleOpenEntry(entry)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleOpenEntry(entry);
                        }
                      }}
                      className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border p-2.5 transition-all ${
                        isSelected
                          ? 'border-[#FE8019] bg-[#FE8019]/10'
                          : 'border-white/10 bg-[#232329] hover:border-[#FE8019]/50 hover:bg-[#28282F]'
                      }`}
                    >
                      {/* Thumbnail / Icon Tile */}
                      <div className="relative mb-2 flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl bg-[#16161A]">
                        {entry.kind === 'image' && activeRootId ? (
                          <img
                            src={api.getFileRawUrl(activeRootId, entry.path, false)}
                            alt={entry.name}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-1.5">
                            <FileTypeIcon kind={entry.kind} className="h-9 w-9" />
                            {!entry.is_dir && ext && (
                              <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#A89984]">
                                {ext}
                              </span>
                            )}
                          </div>
                        )}

                        {!isReadonly && (
                          <div
                            className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingEntry(entry);
                                setRenameValue(entry.name);
                              }}
                              className="rounded-lg bg-black/70 p-1.5 text-[#EBDBB2] hover:bg-[#FE8019] hover:text-[#1D2021]"
                              title="Renombrar"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(entry)}
                              className="rounded-lg bg-black/70 p-1.5 text-[#EBDBB2] hover:bg-[#FB4934] hover:text-white"
                              title="Eliminar"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-[#EBDBB2]" title={entry.name}>
                          {entry.name}
                        </p>
                        <p className="mt-0.5 truncate text-[10px] text-[#A89984]">
                          {entry.is_dir ? 'Carpeta' : formatBytes(entry.size)} · {formatDate(entry.mtime)}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="divide-y divide-white/5 overflow-hidden rounded-2xl border border-white/10 bg-[#222227]">
                {displayedEntries.map((entry) => {
                  const isSelected = previewEntry?.path === entry.path;
                  return (
                    <div
                      key={entry.path}
                      role="button"
                      tabIndex={0}
                      onClick={() => handleOpenEntry(entry)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleOpenEntry(entry);
                        }
                      }}
                      className={`flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition-colors ${
                        isSelected ? 'bg-[#FE8019]/15' : 'hover:bg-white/5'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        {entry.kind === 'image' && activeRootId ? (
                          <img
                            src={api.getFileRawUrl(activeRootId, entry.path, false)}
                            alt={entry.name}
                            loading="lazy"
                            className="h-9 w-9 shrink-0 rounded-lg object-cover"
                          />
                        ) : (
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#16161A]">
                            <FileTypeIcon kind={entry.kind} className="h-4 w-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-[#EBDBB2]">{entry.name}</p>
                          <p className="truncate text-[11px] text-[#A89984]">
                            {searchResults !== null ? `${entry.path} · ` : ''}
                            {entry.is_dir ? 'Carpeta' : formatBytes(entry.size)} · {formatDate(entry.mtime)}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        {!entry.is_dir && activeRootId && (
                          <a
                            href={api.getFileRawUrl(activeRootId, entry.path, true)}
                            download={entry.name}
                            className="rounded-lg p-1.5 text-[#A89984] hover:bg-white/10 hover:text-[#EBDBB2]"
                            title="Descargar"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                        )}
                        {!isReadonly && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingEntry(entry);
                                setRenameValue(entry.name);
                              }}
                              className="rounded-lg p-1.5 text-[#A89984] hover:bg-white/10 hover:text-[#FE8019]"
                              title="Renombrar"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(entry)}
                              className="rounded-lg p-1.5 text-[#A89984] hover:bg-white/10 hover:text-[#FB4934]"
                              title="Eliminar"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Inline Preview Pane */}
          {previewEntry && activeRootId && (
            <div className="flex max-h-[48%] flex-col border-t border-white/10 bg-[#16161A] lg:max-h-none lg:w-[420px] lg:border-l lg:border-t-0">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[#EBDBB2]" title={previewEntry.name}>
                    {previewEntry.name}
                  </p>
                  <p className="text-[11px] text-[#A89984]">
                    {formatBytes(previewEntry.size)} · {formatDate(previewEntry.mtime)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <a
                    href={api.getFileRawUrl(activeRootId, previewEntry.path, true)}
                    download={previewEntry.name}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#FE8019] px-2.5 py-1.5 text-xs font-semibold text-[#1D2021] hover:opacity-90"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Descargar
                  </a>
                  <button
                    type="button"
                    onClick={() => setPreviewEntry(null)}
                    className="rounded-lg p-1.5 text-[#A89984] hover:bg-white/10 hover:text-white"
                    aria-label="Cerrar vista previa"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-auto p-4">
                {previewEntry.kind === 'image' ? (
                  <div className="flex h-full items-center justify-center">
                    <img
                      src={api.getFileRawUrl(activeRootId, previewEntry.path, false)}
                      alt={previewEntry.name}
                      className="max-h-full max-w-full rounded-xl object-contain"
                    />
                  </div>
                ) : previewEntry.kind === 'video' ? (
                  <div className="flex h-full flex-col items-center justify-center">
                    <video
                      key={previewEntry.path}
                      controls
                      preload="metadata"
                      src={api.getFileRawUrl(activeRootId, previewEntry.path, false)}
                      className="max-h-full w-full rounded-xl bg-black"
                    />
                  </div>
                ) : previewEntry.kind === 'audio' ? (
                  <div className="flex h-full flex-col items-center justify-center gap-4">
                    <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-[#B8BB26]/15 text-[#B8BB26]">
                      <Music className="h-10 w-10" />
                    </div>
                    <audio
                      key={previewEntry.path}
                      controls
                      preload="metadata"
                      src={api.getFileRawUrl(activeRootId, previewEntry.path, false)}
                      className="w-full"
                    />
                  </div>
                ) : previewEntry.kind === 'text' ? (
                  textLoading ? (
                    <p className="text-xs text-[#A89984]">Cargando contenido…</p>
                  ) : textError ? (
                    <p className="text-xs text-[#FB4934]">{textError}</p>
                  ) : (
                    <div className="space-y-2">
                      {textPreview?.truncated && (
                        <p className="rounded-lg bg-[#FABD2F]/15 px-2.5 py-1.5 text-[11px] text-[#FABD2F]">
                          Vista previa recortada a 256 KB. Descarga el archivo para verlo completo.
                        </p>
                      )}
                      <pre className="whitespace-pre-wrap break-words rounded-xl border border-white/10 bg-[#111114] p-3 font-mono text-[11px] leading-relaxed text-[#EBDBB2]">
                        {textPreview?.content ?? ''}
                      </pre>
                    </div>
                  )
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-3 py-8 text-center">
                    <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/5">
                      <FileTypeIcon kind={previewEntry.kind} className="h-8 w-8" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-[#EBDBB2]">{previewEntry.name}</p>
                      <p className="mt-1 text-[11px] text-[#A89984]">
                        {previewEntry.mime || 'Archivo binario'} · {formatBytes(previewEntry.size)}
                      </p>
                    </div>
                    <a
                      href={api.getFileRawUrl(activeRootId, previewEntry.path, true)}
                      download={previewEntry.name}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-[#EBDBB2] hover:border-[#FE8019]/50 hover:bg-[#FE8019]/15"
                    >
                      <Download className="h-3.5 w-3.5 text-[#FE8019]" />
                      Descargar archivo
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
