import type { ReactNode } from 'react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { perfRecordRootTabRender } from '../utils/perfMetrics';

import {
  imageRepository,
  runWithDatabaseSpace,
  type ImageListItem,
  type PixorySpace,
} from '../database';
import type { OpenImageViewerFn } from '../navigation/openViewerFromGallery';
import { subscribeAssetMutations } from '../services/assetMutationEvents';
import { subscribeTaxonomyChanged } from '../taxonomy';
import { GlobalAssetWorkspaceScreen } from './GlobalAssetWorkspaceScreen';
import { GlobalGroupsScreen } from './GlobalGroupsScreen';
import { TagsOverviewScreen } from './TagsOverviewScreen';

import { OrganizeInboxProvider, type OrganizeMode } from '../components/OrganizeShared';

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
  onOpenImage?: OpenImageViewerFn;
  onOpenImageDetail?: (imageId: number) => void;
  onOpenNeedsOrganizing?: () => void;
  onSelectionModeChange?: (active: boolean) => void;
  onSendToAi?: (images: ImageListItem[]) => void;
}

export const OrganizeScreen = memo(function OrganizeScreen({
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
  onOpenNeedsOrganizing,
  onSelectionModeChange,
  onSendToAi,
}: OrganizeScreenProps) {
  perfRecordRootTabRender('organize');
  const [mode, setMode] = useState<OrganizeMode>('groups');
  const [needsOrganizingCount, setNeedsOrganizingCount] = useState(0);
  const countReqIdRef = useRef(0);
  const canShowAssets = Boolean(onOpenImage && onOpenImageDetail);
  const effectiveMode: OrganizeMode = mode === 'assets' && !canShowAssets ? 'groups' : mode;

  const refreshInboxCount = useCallback(async () => {
    const reqId = ++countReqIdRef.current;
    try {
      const count = await runWithDatabaseSpace(space, (db) =>
        imageRepository.countNeedsOrganizing(db),
      );
      if (countReqIdRef.current === reqId) {
        setNeedsOrganizingCount(count);
      }
    } catch {
      // Keep previous count silently
    }
  }, [space]);

  useEffect(() => {
    const reqId = ++countReqIdRef.current;
    setNeedsOrganizingCount(0);
    if (!isActive) return undefined;
    void runWithDatabaseSpace(space, (db) => imageRepository.countNeedsOrganizing(db))
      .then((count) => {
        if (countReqIdRef.current === reqId) {
          setNeedsOrganizingCount(count);
        }
      })
      .catch(() => undefined);
    return () => {
      countReqIdRef.current += 1;
    };
  }, [isActive, refreshToken, space]);

  useEffect(() => {
    if (!isActive) return undefined;
    const unsubAssets = subscribeAssetMutations(space, () => {
      void refreshInboxCount();
    });
    const unsubTax = subscribeTaxonomyChanged(space, () => {
      void refreshInboxCount();
    });
    return () => {
      unsubAssets();
      unsubTax();
    };
  }, [isActive, refreshInboxCount, space]);

  useEffect(() => {
    if (effectiveMode !== 'assets') {
      onSelectionModeChange?.(false);
    }
  }, [effectiveMode, onSelectionModeChange]);

  const content =
    effectiveMode === 'assets' && onOpenImage && onOpenImageDetail ? (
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
    ) : effectiveMode === 'tags' ? (
      <TagsOverviewScreen
        footer={footer}
        isActive={isActive}
        onOpenTag={onOpenTag}
        refreshToken={refreshToken}
        space={space}
        mode={effectiveMode}
        onSelectMode={setMode}
      />
    ) : (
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

  return (
    <OrganizeInboxProvider count={needsOrganizingCount} onOpen={onOpenNeedsOrganizing}>
      {content}
    </OrganizeInboxProvider>
  );
});

