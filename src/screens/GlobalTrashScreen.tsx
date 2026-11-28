import React, { useState } from 'react';
import type { PixorySpace } from '../database';
import { TrashScreen } from './TrashScreen';
import { AiHistoryScreen } from './AiHistoryScreen';
import { CompactSegmentedControl } from '../components/CompactSegmentedControl';
import { View, StyleSheet } from 'react-native';

interface GlobalTrashScreenProps {
  onBack: () => void;
  onChanged: () => void;
  refreshToken?: number;
  space?: PixorySpace;
  storageMode?: boolean;
  onOpenThread?: (thread: any) => void;
  onOpenImage?: (imageId: number, activeIpId?: number | null) => void;
}

export function GlobalTrashScreen({
  onBack,
  onChanged,
  refreshToken,
  space = 'normal',
  storageMode,
  onOpenThread,
  onOpenImage,
}: GlobalTrashScreenProps) {
  const [tab, setTab] = useState<'ip' | 'chat'>('ip');

  const titleSlot = (
    <View style={styles.titleSlot}>
      <CompactSegmentedControl
        compact={true}
        getOptionAccessibilityLabel={(option) => `切换到${option.label}回收站`}
        onChange={(val) => setTab(val as 'ip' | 'chat')}
        options={[
          { label: 'IP', value: 'ip' },
          { label: '聊天', value: 'chat' },
        ]}
        value={tab}
      />
    </View>
  );

  if (tab === 'ip') {
    return (
      <TrashScreen
        onBack={onBack}
        onChanged={onChanged}
        refreshToken={refreshToken}
        space={space}
        storageMode={storageMode}
        titleSlot={titleSlot}
        onOpenImage={onOpenImage}
      />
    );
  }

  return (
    <AiHistoryScreen
      forcedFilter="archived"
      onBack={onBack}
      onChanged={onChanged}
      onOpenThread={onOpenThread ?? (() => {})}
      refreshToken={refreshToken}
      space={space}
      titleSlot={titleSlot}
    />
  );
}

const styles = StyleSheet.create({
  titleSlot: {
    alignItems: 'center',
    
    justifyContent: 'center',
  },
});
