// The built-in event cover backgrounds (drawn by scripts/generate-cover-presets.mjs into public/covers).
export const COVER_PRESETS = ['night', 'autumn', 'spring', 'summer', 'winter', 'sunny'] as const
export type CoverPreset = typeof COVER_PRESETS[number]
export const COVER_PRESET_LABELS: Record<CoverPreset, { en: string; ru: string }> = {
  night: { en: 'Night lights', ru: 'Ночные огни' }, autumn: { en: 'Autumn', ru: 'Осень' }, spring: { en: 'Spring', ru: 'Весна' },
  summer: { en: 'Summer', ru: 'Лето' }, winter: { en: 'Winter', ru: 'Зима' }, sunny: { en: 'Sunny day', ru: 'Солнечный день' },
}
export const isCoverPreset = (value: unknown): value is CoverPreset => COVER_PRESETS.includes(value as CoverPreset)
/** Where the website serves a built-in background. */
export const coverPresetPath = (preset: CoverPreset) => `/covers/${preset}.svg`
