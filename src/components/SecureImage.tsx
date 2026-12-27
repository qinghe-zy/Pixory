import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Image, type ImageContentFit, type ImageProps, type ImageStyle } from 'expo-image';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import type { PixorySpace } from '../database';
import { colors, metrics } from '../design/tokens';

export interface SecureImageProps {
  uri: string;
  space: PixorySpace;
  accessibilityLabel?: string;
  allowDownscaling?: boolean;
  blurRadius?: number;
  contentFit?: ImageContentFit;
  decodeFormat?: ImageProps['decodeFormat'];
  decodeTargetSize?: { width: number; height: number } | null;
  onDisplay?: ImageProps['onDisplay'];
  onError?: ImageProps['onError'];
  onLoad?: ImageProps['onLoad'];
  placeholder?: ImageProps['placeholder'];
  placeholderContentFit?: ImageProps['placeholderContentFit'];
  priority?: ImageProps['priority'];
  recyclingKey?: string;
  contentPosition?: ImageProps['contentPosition'];
  style?: StyleProp<ImageStyle>;
  transition?: ImageProps['transition'];
}

export const SecureImage = memo(function SecureImage({
  uri,
  space,
  accessibilityLabel,
  allowDownscaling = true,
  blurRadius,
  contentFit = 'cover',
  decodeFormat,
  decodeTargetSize,
  onDisplay,
  onError,
  onLoad,
  placeholder,
  placeholderContentFit,
  priority,
  recyclingKey,
  contentPosition,
  style,
  transition,
}: SecureImageProps) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const trimmedUri = uri?.trim() ?? '';
  const isFailed = !trimmedUri || failedUri === trimmedUri;

  useEffect(() => {
    setFailedUri((prev) => (prev && prev !== trimmedUri ? null : prev));
  }, [space, trimmedUri]);

  const decodeWidth =
    decodeTargetSize && Number.isFinite(decodeTargetSize.width) && decodeTargetSize.width > 0
      ? Math.max(1, Math.floor(decodeTargetSize.width))
      : undefined;
  const decodeHeight =
    decodeTargetSize && Number.isFinite(decodeTargetSize.height) && decodeTargetSize.height > 0
      ? Math.max(1, Math.floor(decodeTargetSize.height))
      : undefined;

  const source = useMemo(
    () =>
      trimmedUri
        ? decodeWidth && decodeHeight
          ? { uri: trimmedUri, width: decodeWidth, height: decodeHeight }
          : { uri: trimmedUri }
        : undefined,
    [decodeHeight, decodeWidth, trimmedUri],
  );

  const handleError = useCallback<NonNullable<ImageProps['onError']>>(
    (event) => {
      setFailedUri(trimmedUri);
      onError?.(event);
    },
    [onError, trimmedUri],
  );

  const handleLoad = useCallback<NonNullable<ImageProps['onLoad']>>(
    (event) => {
      setFailedUri((prev) => (prev !== null ? null : prev));
      onLoad?.(event);
    },
    [onLoad],
  );

  if (isFailed || !source) {
    return (
      <View
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="image"
        style={[styles.fallbackContainer, style as StyleProp<ViewStyle>]}
      >
        <Ionicons color={colors.text.secondary} name="image-outline" size={metrics.iconSizeMd} />
      </View>
    );
  }

  return (
    <Image
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="image"
      allowDownscaling={allowDownscaling}
      blurRadius={blurRadius}
      cachePolicy={space === 'personal' ? 'memory' : 'memory-disk'}
      contentFit={contentFit}
      decodeFormat={decodeFormat}
      onDisplay={onDisplay}
      onError={handleError}
      onLoad={handleLoad}
      placeholder={placeholder}
      placeholderContentFit={placeholderContentFit}
      priority={priority}
      recyclingKey={recyclingKey ?? trimmedUri}
      contentPosition={contentPosition}
      source={source}
      style={style}
      transition={transition}
    />
  );
});

const styles = StyleSheet.create({
  fallbackContainer: {
    alignItems: 'center',
    backgroundColor: colors.background.soft,
    justifyContent: 'center',
    overflow: 'hidden',
  },
});

export async function clearPersonalImageCache(): Promise<void> {
  const results = await Promise.allSettled([Image.clearMemoryCache()]);

  for (const result of results) {
    if (result.status === 'rejected') {
      console.warn('Pixory personal image cache clear failed.', {
        message: result.reason instanceof Error ? result.reason.message : 'unknown cache clear error',
      });
    }
  }
}
