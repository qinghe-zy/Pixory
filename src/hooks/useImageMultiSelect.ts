import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform } from 'react-native';

export interface UseImageMultiSelectOptions {
  /**
   * When true, skips pruning `selectedImageIds` against `visibleImageIds`
   * (for example while a paged cursor query is loading or waiting for interactions).
   */
  preserveSelection?: boolean;
  /** Opens directly in multi-select mode (e.g. from IpDetail peek "多选"). */
  initialSelectionMode?: boolean;
  /** Pre-selected asset IDs when entering directly in selection mode. */
  initialSelectedImageIds?: number[];
}

export function useImageMultiSelect(
  visibleImageIds: number[],
  options?: UseImageMultiSelectOptions,
) {
  const preserveSelection = options?.preserveSelection ?? false;
  const initialIds = options?.initialSelectedImageIds;
  const [selectedImageIds, setSelectedImageIds] = useState<number[]>(() =>
    initialIds && initialIds.length > 0 ? [...new Set(initialIds)] : [],
  );
  const [selectionModeActive, setSelectionModeActive] = useState(() =>
    Boolean(options?.initialSelectionMode || (initialIds && initialIds.length > 0)),
  );
  const selectedCount = selectedImageIds.length;
  const isSelectionMode = selectionModeActive || selectedCount > 0;
  const visibleIdSet = useMemo(() => new Set(visibleImageIds), [visibleImageIds]);
  const visibleImageIdsRef = useRef(visibleImageIds);
  visibleImageIdsRef.current = visibleImageIds;
  const allSelected = visibleImageIds.length > 0 && selectedCount === visibleImageIds.length;

  useEffect(() => {
    if (preserveSelection) {
      return;
    }
    setSelectedImageIds((current) => {
      if (current.length === 0) {
        return current;
      }
      const next = current.filter((imageId) => visibleIdSet.has(imageId));
      return next.length === current.length ? current : next;
    });
  }, [preserveSelection, visibleIdSet]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !isSelectionMode) {
      return undefined;
    }

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectionModeActive(false);
      setSelectedImageIds([]);
      return true;
    });

    return () => subscription.remove();
  }, [isSelectionMode]);

  const enterSelection = useCallback((imageId?: number) => {
    setSelectionModeActive(true);
    if (typeof imageId === 'number' && imageId > 0) {
      setSelectedImageIds([imageId]);
    }
  }, []);

  const toggleSelection = useCallback((imageId: number) => {
    setSelectionModeActive(true);
    setSelectedImageIds((current) =>
      current.includes(imageId) ? current.filter((item) => item !== imageId) : [...current, imageId]
    );
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectionModeActive(true);
    setSelectedImageIds((current) => {
      const ids = visibleImageIdsRef.current;
      return ids.length > 0 && current.length === ids.length ? [] : ids;
    });
  }, []);

  const applyRuleSelection = useCallback((imageIds: number[]) => {
    const nextIds = imageIds.filter((imageId) => visibleIdSet.has(imageId));
    setSelectionModeActive(true);
    setSelectedImageIds([...new Set(nextIds)]);
  }, [visibleIdSet]);

  const clearSelection = useCallback(() => {
    setSelectionModeActive(false);
    setSelectedImageIds([]);
  }, []);

  return useMemo(
    () => ({
      applyRuleSelection,
      allSelected,
      clearSelection,
      enterSelection,
      isSelectionMode,
      selectedCount,
      selectedImageIds,
      setSelectedImageIds,
      toggleSelectAll,
      toggleSelection,
    }),
    [
      allSelected,
      applyRuleSelection,
      clearSelection,
      enterSelection,
      isSelectionMode,
      selectedCount,
      selectedImageIds,
      toggleSelectAll,
      toggleSelection,
    ],
  );
}
