/** 与药箱位置选择器使用同一组持久化 ID。 */
export const MEDICINE_LOCATIONS = [
  { id: 'living', label: '客厅主药箱' },
  { id: 'fridge', label: '冰箱保鲜层' },
  { id: 'portable', label: '随身便携药盒' },
] as const;

/** 将明确的位置名称或 ID 对齐到药箱存储值。 */
export function medicineLocationId(value: string): string | null {
  return MEDICINE_LOCATIONS.find((location) =>
    location.id === value || (value.length >= 2 && (location.label.includes(value) || value.includes(location.label))),
  )?.id ?? null;
}
