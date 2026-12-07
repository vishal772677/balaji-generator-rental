import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import { ImagePlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { GeneratorOption } from '../types';
import {
  ALLOWED_FUEL_TYPES,
  ALLOWED_PHASES,
  CatalogUnitInput,
  MAX_UPLOAD_BYTES,
  validateCatalogInput,
} from '../utils/catalog';
import {
  createCatalogUnit,
  deleteCatalogUnit,
  deleteCatalogUnitPhoto,
  updateCatalogUnit,
  uploadCatalogPhoto,
} from '../services/googleSheets';
import { formatRupees } from '../utils/bookingQuery';
import { GeneratorImage } from './GeneratorImage';

interface OwnerCatalogManagerProps {
  ownerToken: string;
  catalog: GeneratorOption[];
  onCatalogUpdated: (nextCatalog: GeneratorOption[], notice: string) => void;
  onError: (message: string) => void;
}

const EMPTY_FORM: CatalogUnitInput = {
  name: '',
  kva: 100,
  fuelType: 'Diesel',
  phase: 'Three-Phase 400V',
  dailyRate: 8500,
  noiseLevelDb: 65,
  fuelTankLiters: 250,
  bestFor: '',
  summary: '',
  imageUrl: '',
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read selected photo file.'));
    reader.readAsDataURL(file);
  });
}

async function compressPhotoToDataUrl(file: File): Promise<string> {
  const rawDataUrl = await readFileAsDataUrl(file);
  // Already tiny enough to upload fast and back up inside Google Sheets
  if (file.size <= 32_000) {
    return rawDataUrl;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 840;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        let compressed = canvas.toDataURL('image/jpeg', 0.72);
        // Keep base64 payload comfortably under 45k chars so Google Sheets cell backup succeeds
        if (compressed.length > 44_000) {
          compressed = canvas.toDataURL('image/jpeg', 0.56);
        }
        resolve(compressed.startsWith('data:image/') ? compressed : rawDataUrl);
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export function OwnerCatalogManager({
  ownerToken,
  catalog,
  onCatalogUpdated,
  onError,
}: OwnerCatalogManagerProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<GeneratorOption | null>(null);
  const [form, setForm] = useState<CatalogUnitInput>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyCardId, setBusyCardId] = useState<string | null>(null);

  const modalFileInputRef = useRef<HTMLInputElement | null>(null);
  const quickUploadUnitRef = useRef<GeneratorOption | null>(null);
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);

  const openAddModal = () => {
    setEditingUnit(null);
    setForm(EMPTY_FORM);
    setErrors({});
    setSaveError(null);
    setPhotoError(null);
    setEditorOpen(true);
  };

  const openEditModal = (unit: GeneratorOption) => {
    setEditingUnit(unit);
    setForm({
      name: unit.name,
      kva: unit.kva,
      fuelType: unit.fuelType,
      phase: unit.phase,
      dailyRate: unit.dailyRate,
      noiseLevelDb: unit.noiseLevelDb,
      fuelTankLiters: unit.fuelTankLiters,
      bestFor: unit.bestFor,
      summary: unit.summary,
      imageUrl: unit.imageUrl,
    });
    setErrors({});
    setSaveError(null);
    setPhotoError(null);
    setEditorOpen(true);
  };

  const updateField = <K extends keyof CatalogUnitInput>(field: K, value: CatalogUnitInput[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (saveError) setSaveError(null);
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handlePhotoUpload = async (file: File): Promise<string | null> => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      throw new Error('Please choose a JPEG, PNG, or WebP photo.');
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new Error('Photo must be smaller than 5 MB.');
    }
    const dataUrl = await compressPhotoToDataUrl(file);
    return uploadCatalogPhoto(ownerToken, dataUrl);
  };

  const handleModalFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setPhotoError(null);
    setIsUploadingPhoto(true);
    try {
      const uploadedUrl = await handlePhotoUpload(file);
      if (uploadedUrl) {
        updateField('imageUrl', uploadedUrl);
      }
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Unable to upload photo.');
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleQuickPhotoClick = (unit: GeneratorOption) => {
    quickUploadUnitRef.current = unit;
    quickFileInputRef.current?.click();
  };

  const handleQuickFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const unit = quickUploadUnitRef.current;
    if (!file || !unit) return;

    setBusyCardId(unit.id);
    try {
      const uploadedUrl = await handlePhotoUpload(file);
      if (uploadedUrl) {
        const res = await updateCatalogUnit(ownerToken, unit.id, {
          name: unit.name,
          kva: unit.kva,
          fuelType: unit.fuelType,
          phase: unit.phase,
          dailyRate: unit.dailyRate,
          noiseLevelDb: unit.noiseLevelDb,
          fuelTankLiters: unit.fuelTankLiters,
          bestFor: unit.bestFor,
          summary: unit.summary,
          imageUrl: uploadedUrl,
        });
        onCatalogUpdated(res.catalog, `Updated photo for ${unit.name}.`);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to upload photo.');
    } finally {
      setBusyCardId(null);
      quickUploadUnitRef.current = null;
    }
  };

  const handleQuickRemovePhoto = async (unit: GeneratorOption) => {
    setBusyCardId(unit.id);
    try {
      const res = await deleteCatalogUnitPhoto(ownerToken, unit.id);
      onCatalogUpdated(res.catalog, `Removed photo from ${unit.name}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to remove photo.');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleDeleteUnit = async (unit: GeneratorOption) => {
    setBusyCardId(unit.id);
    try {
      const res = await deleteCatalogUnit(ownerToken, unit.id);
      setConfirmDeleteId(null);
      onCatalogUpdated(res.catalog, `Deleted ${unit.name} from catalog.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to delete generator.');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleSaveSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    const validationErrors = validateCatalogInput(form);
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      return;
    }

    setIsSaving(true);
    try {
      if (editingUnit) {
        const res = await updateCatalogUnit(ownerToken, editingUnit.id, form);
        onCatalogUpdated(res.catalog, `Saved changes to ${res.unit.name}.`);
      } else {
        const res = await createCatalogUnit(ownerToken, form);
        onCatalogUpdated(res.catalog, `Added ${res.unit.name} to live catalog.`);
      }
      setEditorOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to save generator.';
      setSaveError(message);
      onError(message);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Hidden input for fast 1-click photo upload on cards */}
      <input
        ref={quickFileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => void handleQuickFileChange(e)}
        className="hidden"
        aria-label="Upload generator photo"
      />

      {/* Section Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Live Fleet Management · Changes appear immediately on the Client Site
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
            Manage Generator Catalog
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            <span className="font-mono font-semibold tabular-nums text-slate-900">{catalog.length}</span>{' '}
            generator model{catalog.length === 1 ? '' : 's'} active for customer queries.
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-amber-700 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Generator</span>
        </button>
      </div>

      {/* Catalog Grid */}
      {catalog.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <h2 className="text-base font-semibold text-slate-950">Your generator catalog is empty</h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Add your first generator model so customers can select it on the booking page.
          </p>
          <button
            type="button"
            onClick={openAddModal}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add First Generator</span>
          </button>
        </div>
      ) : (
        <div
          data-testid="owner-catalog-grid"
          className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3"
        >
          {catalog.map((unit) => {
            const isBusy = busyCardId === unit.id;
            const confirmingDelete = confirmDeleteId === unit.id;

            return (
              <article
                key={unit.id}
                data-testid={`owner-catalog-card-${unit.id}`}
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-slate-200 bg-slate-100">
                  <GeneratorImage
                    src={unit.imageUrl}
                    alt={unit.name}
                    title={unit.name}
                    subtitle={`${unit.kva} kVA · ${unit.fuelType}`}
                    className="h-full w-full object-cover"
                  />
                </div>

                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-slate-500">
                      {unit.id} · {unit.kva} kVA · {unit.fuelType}
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-slate-950">
                      {formatRupees(unit.dailyRate)}/day
                    </span>
                  </div>

                  <h2 className="mt-1.5 text-base font-bold text-slate-950">{unit.name}</h2>
                  <p className="mt-1 text-xs font-medium text-amber-800">Best for: {unit.bestFor}</p>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600 line-clamp-2">{unit.summary}</p>

                  {/* Photo Quick Controls */}
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleQuickPhotoClick(unit)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                    >
                      <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{unit.imageUrl ? 'Change Photo' : 'Upload Photo'}</span>
                    </button>

                    {unit.imageUrl && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickRemovePhoto(unit)}
                        className="rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        Delete Photo
                      </button>
                    )}
                  </div>

                  {/* Card Footer: Edit & Delete */}
                  <div className="mt-auto pt-4">
                    <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-3.5">
                      {confirmingDelete ? (
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-red-700">Delete this unit?</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteUnit(unit)}
                              className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                            >
                              {isBusy ? 'Deleting...' : 'Confirm Delete'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(unit)}
                            aria-label={`Edit ${unit.name}`}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Edit Details</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(unit.id)}
                            aria-label={`Delete ${unit.name}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:border-red-300 hover:bg-red-50 whitespace-nowrap"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Add / Edit Generator Modal */}
      {editorOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="catalog-editor-title"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {editingUnit ? `Editing ${editingUnit.id}` : 'New Fleet Model'}
                </p>
                <h2 id="catalog-editor-title" className="text-lg font-bold text-slate-950">
                  {editingUnit ? `Edit ${editingUnit.name}` : 'Add Generator to Catalog'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="Close catalog editor"
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveSubmit} noValidate className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
                {/* Photo Upload & Delete Section */}
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                    <div className="h-28 w-40 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white">
                      <GeneratorImage
                        src={form.imageUrl ?? ''}
                        alt={form.name || 'Generator preview'}
                        title={form.name || 'No Photo Uploaded'}
                        subtitle="Preview"
                        className="h-full w-full object-cover"
                      />
                    </div>

                    <div className="flex-1 space-y-2">
                      <p className="text-sm font-semibold text-slate-950">Generator Photo</p>
                      <p className="text-xs text-slate-600">
                        Upload a JPEG, PNG, or WebP photo (max 5 MB). Shown on the client booking page.
                      </p>

                      <input
                        ref={modalFileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => void handleModalFileChange(e)}
                        className="hidden"
                        aria-label="Select generator photo file"
                      />

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isUploadingPhoto}
                          onClick={() => modalFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                        >
                          <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {isUploadingPhoto
                              ? 'Uploading...'
                              : form.imageUrl
                                ? 'Upload New Photo'
                                : 'Upload Photo'}
                          </span>
                        </button>

                        {form.imageUrl && (
                          <button
                            type="button"
                            disabled={isUploadingPhoto}
                            onClick={() => {
                              updateField('imageUrl', '');
                              setPhotoError(null);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:border-red-300 hover:bg-red-50 whitespace-nowrap"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Remove Photo</span>
                          </button>
                        )}
                      </div>

                      {photoError && (
                        <p role="alert" className="text-xs font-medium text-red-700">
                          {photoError}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Basic Specs */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label htmlFor="cat-name" className="block text-sm font-medium text-slate-800">
                      Generator Name *
                    </label>
                    <input
                      id="cat-name"
                      type="text"
                      placeholder="e.g. SilentPro 150 kVA"
                      value={form.name}
                      onChange={(e) => updateField('name', e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                    />
                    {errors.name && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                        {errors.name}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="cat-kva" className="block text-sm font-medium text-slate-800">
                      Capacity (kVA) *
                    </label>
                    <input
                      id="cat-kva"
                      type="number"
                      min={5}
                      max={5000}
                      value={form.kva}
                      onChange={(e) => updateField('kva', Number(e.target.value))}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-amber-600 focus:outline-none"
                    />
                    {errors.kva && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                        {errors.kva}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="cat-rate" className="block text-sm font-medium text-slate-800">
                      Daily Rate (₹) *
                    </label>
                    <input
                      id="cat-rate"
                      type="number"
                      min={100}
                      max={1000000}
                      value={form.dailyRate}
                      onChange={(e) => updateField('dailyRate', Number(e.target.value))}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-amber-600 focus:outline-none"
                    />
                    {errors.dailyRate && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                        {errors.dailyRate}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="cat-fuel" className="block text-sm font-medium text-slate-800">
                      Fuel Type *
                    </label>
                    <select
                      id="cat-fuel"
                      value={form.fuelType}
                      onChange={(e) => updateField('fuelType', e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                    >
                      {ALLOWED_FUEL_TYPES.map((fuel) => (
                        <option key={fuel} value={fuel}>
                          {fuel}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="cat-phase" className="block text-sm font-medium text-slate-800">
                      Electrical Phase *
                    </label>
                    <select
                      id="cat-phase"
                      value={form.phase}
                      onChange={(e) =>
                        updateField('phase', e.target.value as 'Single-Phase 240V' | 'Three-Phase 400V')
                      }
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                    >
                      {ALLOWED_PHASES.map((phase) => (
                        <option key={phase} value={phase}>
                          {phase}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="cat-noise" className="block text-sm font-medium text-slate-800">
                      Noise Level (dBA) *
                    </label>
                    <input
                      id="cat-noise"
                      type="number"
                      min={40}
                      max={120}
                      value={form.noiseLevelDb}
                      onChange={(e) => updateField('noiseLevelDb', Number(e.target.value))}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-amber-600 focus:outline-none"
                    />
                    {errors.noiseLevelDb && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                        {errors.noiseLevelDb}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="cat-tank" className="block text-sm font-medium text-slate-800">
                      Fuel Tank (Liters) *
                    </label>
                    <input
                      id="cat-tank"
                      type="number"
                      min={10}
                      max={20000}
                      value={form.fuelTankLiters}
                      onChange={(e) => updateField('fuelTankLiters', Number(e.target.value))}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-amber-600 focus:outline-none"
                    />
                    {errors.fuelTankLiters && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                        {errors.fuelTankLiters}
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="cat-bestfor" className="block text-sm font-medium text-slate-800">
                      Best For *
                    </label>
                    <input
                      id="cat-bestfor"
                      type="text"
                      placeholder="e.g. Weddings, offices & mid-size venues"
                      value={form.bestFor}
                      onChange={(e) => updateField('bestFor', e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                    />
                    {errors.bestFor && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                        {errors.bestFor}
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="cat-summary" className="block text-sm font-medium text-slate-800">
                      Short Description *
                    </label>
                    <textarea
                      id="cat-summary"
                      rows={2}
                      placeholder="Brief highlight of canopy, soundproofing, or mobility..."
                      value={form.summary}
                      onChange={(e) => updateField('summary', e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                    />
                    {errors.summary && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                        {errors.summary}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {saveError && (
                <div
                  role="alert"
                  className="border-t border-red-200 bg-red-50 px-6 py-3 text-xs font-medium text-red-800"
                >
                  {saveError}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving || isUploadingPhoto}
                  className="rounded-lg bg-amber-600 px-5 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                >
                  {isSaving ? 'Saving...' : editingUnit ? 'Save Changes' : 'Add to Catalog'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
