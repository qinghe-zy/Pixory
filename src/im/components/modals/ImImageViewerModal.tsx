import type { PixorySpace } from '../../../database';
import { ChatImageGalleryModal } from '../../../components/common/ChatImageGalleryModal';
import type { ChatGalleryImageItem } from '../../../utils/chatImageGallery';

export interface ImImageViewerModalProps {
  visible: boolean;
  images?: ReadonlyArray<ChatGalleryImageItem>;
  initialIndex?: number;
  imageUri?: string | null;
  space?: PixorySpace;
  onClose: () => void;
}

export function ImImageViewerModal({
  visible,
  images,
  initialIndex = 0,
  imageUri,
  space = 'normal',
  onClose,
}: ImImageViewerModalProps) {
  return (
    <ChatImageGalleryModal
      images={images}
      imageUri={imageUri}
      initialIndex={initialIndex}
      onClose={onClose}
      space={space}
      visible={visible}
    />
  );
}
