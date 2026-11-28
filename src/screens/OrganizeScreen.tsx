import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';

import type { ImageListItem, PixorySpace } from '../database';
import type { HeroSourceRect } from '../components/SharedAssetHeroOverlay';
import type { ImageViewerContext } from '../navigation/imageViewerContext';
import { GlobalAssetWorkspaceScreen } from './GlobalAssetWorkspaceScreen';
import { GlobalGroupsScreen } from './GlobalGroupsScreen';
import { TagsOverviewScreen } from './TagsOverviewScreen';

import { type OrganizeMode } from '../components/OrganizeShared';

interface OrganizeScreenProps {
  space?: PixorySpace;
  isActive?: boolean;
  refreshToken: number;
  footer?: ReactNode;
  onChanged?: () => void;
  onCreateFirstIp?: () => void;
  onCreateGroup?: (ipId?: number) => void;
  onOpenCoverPicker: (ipId: number, groupId: number) => void;
  onEditGroup: (ipId: number, groupId: number) => void;
  onOpenGroup: (ipId: number, groupId: number) => void;
  onImportImagesToGroup?: (ipId: number, groupId: number) => void;
  onImportVideosToGroup?: (ipId: number, groupId: number) => void;
  onOpenTag: (tagId: number) => void;
  onOpenImage?: (
    imageId: number,
    context: ImageViewerContext,
    heroOriginRect?: HeroSourceRect | null,
    heroScopeKey?: string,
  ) => void;
  onOpenImageDetail?: (imageId: number) => void;
  onSelectionModeChange?: (active: boolean) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
}

export function OrganizeScreen({
  space = 'normal',
  isActive = true,
  refreshToken,
  footer,
  onChanged,
  onCreateFirstIp,
  onCreateGroup,
  onOpenCoverPicker,
  onEditGroup,
  onOpenGroup,
  onImportImagesToGroup,
  onImportVideosToGroup,
  onOpenTag,
  onOpenImage,
  onOpenImageDetail,
  onSelectionModeChange,
  onSendToAi,
}: OrganizeScreenProps) {
  const [mode, setMode] = useState<OrganizeMode>('groups');
  const canShowAssets = Boolean(onOpenImage && onOpenImageDetail);
  const effectiveMode: OrganizeMode = mode === 'assets' && !canShowAssets ? 'groups' : mode;

  useEffect(() => {
    if (effectiveMode !== 'assets') {
      onSelectionModeChange?.(false);
    }
  }, [effectiveMode, onSelectionModeChange]);

  if (effectiveMode === 'assets' && onOpenImage && onOpenImageDetail) {
    return (
      <GlobalAssetWorkspaceScreen
        footer={footer}
        isActive={isActive}
        mode={effectiveMode}
        onChanged={onChanged}
        onOpenImage={onOpenImage}
        onOpenImageDetail={onOpenImageDetail}
        onSelectMode={setMode}
        onSelectionModeChange={onSelectionModeChange}
        onSendToAi={onSendToAi}
        refreshToken={refreshToken}
        space={space}
      />
    );
  }

  if (effectiveMode === 'tags') {
    return (
      <TagsOverviewScreen
        footer={footer}
        isActive={isActive}
        onOpenTag={onOpenTag}
        refreshToken={refreshToken}
        space={space}
        mode={effectiveMode}
        onSelectMode={setMode}
      />
    );
  }

  return (
    <GlobalGroupsScreen
      footer={footer}
      isActive={isActive}
      onCreateFirstIp={onCreateFirstIp}
      onCreateGroup={onCreateGroup}
      onEditGroup={onEditGroup}
      onImportImagesToGroup={onImportImagesToGroup}
      onImportVideosToGroup={onImportVideosToGroup}
      onOpenCoverPicker={onOpenCoverPicker}
      onOpenGroup={onOpenGroup}
      refreshToken={refreshToken}
      space={space}
      mode={effectiveMode}
      onSelectMode={setMode}
    />
  );
}








