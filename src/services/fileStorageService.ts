import * as FileSystem from 'expo-file-system/legacy';
import type { PixorySpace } from '../database';
import { copyUriToFileWithProgress } from '../native/pixoryMediaModule';
import { registerPersonalSessionCleanup } from './personalSessionCleanup';

const APP_STORAGE_ROOT_DIR_NAME = 'pixory';
const PERSONAL_STORAGE_ROOT_DIR_NAME = 'pixory_personal';
const ORIGINALS_DIR_NAME = 'originals';
const THUMBNAILS_DIR_NAME = 'thumbnails';
const EXPORTS_DIR_NAME = 'exports';
const TEMP_DIR_NAME = 'temp';
const PROFILE_DIR_NAME = 'profile';
const AI_DOCUMENTS_DIR_NAME = 'ai_documents';
const AI_ROLE_AVATARS_DIR_NAME = 'ai_role_avatars';
const STICKERS_DIR_NAME = 'stickers';
const STICKER_PACKS_DIR_NAME = 'sticker_packs';

export interface ManagedFileInfo {
  uri: string;
  exists: boolean;
  isDirectory: boolean;
  size: number | null;
  modificationTime: number | null;
  name: string;
  extension: string | null;
}

export interface FileStorageDevelopmentCheckResult {
  appStorageRoot: string;
  directories: Array<{
    key: 'originals' | 'thumbnails' | 'exports' | 'temp';
    uri: string;
    exists: boolean;
  }>;
  sampleOriginalDestination: string;
  sampleThumbnailDestination: string;
}

function getDocumentDirectoryOrThrow(): string {
  if (!FileSystem.documentDirectory) {
    throw new Error('Expo document directory is unavailable on this platform.');
  }

  return FileSystem.documentDirectory;
}

function normalizeDirectoryUri(directoryUri: string): string {
  return directoryUri.endsWith('/') ? directoryUri : `${directoryUri}/`;
}

function getAppStorageRootDir(): string {
  return normalizeDirectoryUri(`${getDocumentDirectoryOrThrow()}${APP_STORAGE_ROOT_DIR_NAME}`);
}

export function getStorageRootDir(space: PixorySpace = 'normal'): string {
  const rootName = space === 'personal' ? PERSONAL_STORAGE_ROOT_DIR_NAME : APP_STORAGE_ROOT_DIR_NAME;
  return normalizeDirectoryUri(`${getDocumentDirectoryOrThrow()}${rootName}`);
}

function hasTraversalSegment(value: string): boolean {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return true;
  }
  return (
    value.includes('\0') ||
    decoded.includes('\0') ||
    /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value) ||
    /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(decoded)
  );
}

function joinPath(baseDir: string, childName: string): string {
  if (!childName || /[\x00-\x1f\\?#]/.test(childName) || childName.startsWith('/')) {
    throw new Error('Invalid storage path segment.');
  }
  const normalizedChild = childName.endsWith('/') ? childName.slice(0, -1) : childName;
  const segments = normalizedChild.split('/');
  for (const segment of segments) {
    if (!segment) {
      throw new Error('Invalid storage path segment.');
    }
    let decodedSegment: string;
    try {
      decodedSegment = decodeURIComponent(segment);
    } catch {
      throw new Error('Invalid storage path segment.');
    }
    if (
      segment === '.' ||
      segment === '..' ||
      decodedSegment === '.' ||
      decodedSegment === '..' ||
      decodedSegment.includes('/') ||
      decodedSegment.includes('\\') ||
      /[\x00-\x1f?#]/.test(decodedSegment)
    ) {
      throw new Error('Invalid storage path segment.');
    }
  }
  return `${normalizeDirectoryUri(baseDir)}${childName}`;
}

function buildIpScopedDir(baseDir: string, ipId: number): string {
  return normalizeDirectoryUri(joinPath(baseDir, `ip_${ipId}`));
}

function getFileNameFromUri(fileUri: string): string {
  const [cleanUri] = fileUri.split('?');
  return cleanUri.split('/').pop() ?? '';
}

function getSafeExtension(filename: string): string {
  const match = /\.[A-Za-z0-9]+$/.exec(filename.trim());
  return match ? match[0].toLowerCase() : '.bin';
}

function getFileStem(filename: string): string {
  const extension = getSafeExtension(filename);

  if (extension === '.bin' && !filename.toLowerCase().endsWith('.bin')) {
    return filename;
  }

  return filename.slice(0, Math.max(0, filename.length - extension.length));
}

function sanitizeFileStem(filename: string): string {
  const normalized = getFileStem(filename)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized || 'asset';
}

async function ensureDirectoryExists(directoryUri: string): Promise<void> {
  const normalizedDir = normalizeDirectoryUri(directoryUri);
  const info = await FileSystem.getInfoAsync(normalizedDir);

  if (info.exists && !info.isDirectory) {
    throw new Error(`Expected a directory but found a file at ${normalizedDir}`);
  }

  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(normalizedDir, { intermediates: true });
  }
}

async function ensureSourceFileExists(sourceUri: string): Promise<void> {
  if (isAndroidContentUri(sourceUri)) {
    return;
  }
  const fileInfo = await FileSystem.getInfoAsync(sourceUri);

  if (!fileInfo.exists || fileInfo.isDirectory) {
    throw new Error(`Source file is unavailable: ${sourceUri}`);
  }
}

function isAndroidContentUri(fileUri: string): boolean {
  return fileUri.startsWith('content://');
}

async function copyContentUriWithNativeStream(sourceUri: string, destinationUri: string): Promise<void> {
  await copyUriToFileWithProgress(sourceUri, destinationUri);
}

const ensuredDirectorySpaces = new Set<PixorySpace>();

export function resetEnsuredAppDirectoriesCache(space?: PixorySpace): void {
  if (space) {
    ensuredDirectorySpaces.delete(space);
  } else {
    ensuredDirectorySpaces.clear();
  }
}

export function isAppDirectoriesEnsured(space: PixorySpace): boolean {
  return ensuredDirectorySpaces.has(space);
}

registerPersonalSessionCleanup('ensuredAppDirectoriesCache', () =>
  resetEnsuredAppDirectoriesCache('personal'),
);

export async function ensureAppDirectories(space: PixorySpace = 'normal'): Promise<void> {
  if (ensuredDirectorySpaces.has(space)) {
    return;
  }
  const rootDir = getStorageRootDir(space);
  await ensureDirectoryExists(rootDir);
  const subDirectories = [
    getOriginalsDir(space),
    getThumbnailsDir(space),
    getExportsDir(space),
    getTempDir(space),
    getAiDocumentsDir(space),
    getAiRoleAvatarsDir(space),
    getStickersDir(space),
    getStickerPacksDir(space),
    ...(space === 'normal' ? [getProfileDir()] : []),
  ];

  await Promise.all(subDirectories.map((directoryUri) => ensureDirectoryExists(directoryUri)));
  ensuredDirectorySpaces.add(space);
}

export function getOriginalsDir(space: PixorySpace = 'normal'): string {
  return normalizeDirectoryUri(joinPath(getStorageRootDir(space), ORIGINALS_DIR_NAME));
}

export function getThumbnailsDir(space: PixorySpace = 'normal'): string {
  return normalizeDirectoryUri(joinPath(getStorageRootDir(space), THUMBNAILS_DIR_NAME));
}

export function getExportsDir(space: PixorySpace = 'normal'): string {
  return normalizeDirectoryUri(joinPath(getStorageRootDir(space), EXPORTS_DIR_NAME));
}

export function getTempDir(space: PixorySpace = 'normal'): string {
  return normalizeDirectoryUri(joinPath(getStorageRootDir(space), TEMP_DIR_NAME));
}

export function getProfileDir(): string {
  return normalizeDirectoryUri(joinPath(getAppStorageRootDir(), PROFILE_DIR_NAME));
}

export function getAiDocumentsDir(space: PixorySpace = 'normal'): string {
  return normalizeDirectoryUri(joinPath(getStorageRootDir(space), AI_DOCUMENTS_DIR_NAME));
}

export function getAiRoleAvatarsDir(space: PixorySpace = 'normal'): string {
  return normalizeDirectoryUri(joinPath(getStorageRootDir(space), AI_ROLE_AVATARS_DIR_NAME));
}

export function getAiKnowledgeBaseDocumentsDir(space: PixorySpace, knowledgeBaseId: string): string {
  return normalizeDirectoryUri(joinPath(getAiDocumentsDir(space), `kb_${knowledgeBaseId}`));
}

export function getAiIpDocumentsDir(space: PixorySpace, ipId: number): string {
  return normalizeDirectoryUri(joinPath(getAiDocumentsDir(space), `ip_${ipId}`));
}

export function getStickersDir(space: PixorySpace = 'normal'): string {
  return normalizeDirectoryUri(joinPath(getStorageRootDir(space), STICKERS_DIR_NAME));
}

export function getStickerPacksDir(space: PixorySpace = 'normal'): string {
  return normalizeDirectoryUri(joinPath(getStorageRootDir(space), STICKER_PACKS_DIR_NAME));
}

export function generateInternalFilename(originalFilename: string): string {
  const safeExtension = getSafeExtension(originalFilename);
  const safeStem = sanitizeFileStem(originalFilename).slice(0, 32);
  const timestamp = new Date().toISOString().replace(/[-:.TZ]/g, '');
  const randomSuffix = Math.random().toString(36).slice(2, 8);

  return `${safeStem}_${timestamp}_${randomSuffix}${safeExtension}`;
}

function isDisallowedCopySourceUri(sourceUri: string): boolean {
  const trimmed = sourceUri.trim();
  const schemeMatch = /^([a-z][a-z0-9+.-]+):/i.exec(trimmed);
  if (!schemeMatch) {
    return true;
  }
  const scheme = schemeMatch[1].toLowerCase();
  if (scheme === 'content' || scheme === 'ph' || scheme === 'assets-library' || scheme === 'android.resource') {
    return trimmed.includes('\0');
  }
  if (scheme === 'file') {
    return hasTraversalSegment(trimmed);
  }
  return true;
}

function assertSafeCopyUris(sourceUri: string, destinationUri: string): void {
  if (!sourceUri.trim() || !destinationUri.trim()) {
    throw new Error('Source or destination file URI is empty.');
  }
  if (isDisallowedCopySourceUri(sourceUri)) {
    throw new Error('Unsupported or unsafe source file URI.');
  }
  const destSchemeMatch = /^([a-z][a-z0-9+.-]+):/i.exec(destinationUri.trim());
  const destScheme = destSchemeMatch?.[1].toLowerCase();
  if (destScheme !== 'file' || hasTraversalSegment(destinationUri)) {
    throw new Error('Unsafe destination file URI.');
  }
}

async function copyFileWithContentUriFallback(
  sourceUri: string,
  destinationUri: string,
  contextLabel: string
): Promise<void> {
  assertSafeCopyUris(sourceUri, destinationUri);
  const existingDestInfo = await FileSystem.getInfoAsync?.(destinationUri).catch(() => null);
  const destPreExisted = Boolean(existingDestInfo?.exists);

  try {
    await FileSystem.copyAsync({
      from: sourceUri,
      to: destinationUri,
    });
  } catch (error) {
    if (!isAndroidContentUri(sourceUri)) {
      if (!destPreExisted) {
        await FileSystem.deleteAsync?.(destinationUri, { idempotent: true }).catch(() => undefined);
      }
      throw error;
    }

    console.warn(`Pixory ${contextLabel} copyAsync failed for content URI, retrying with native stream copy.`, {
      error: error instanceof Error ? error.message : 'unknown copy error',
    });

    try {
      await copyContentUriWithNativeStream(sourceUri, destinationUri);
    } catch (nativeError) {
      if (!destPreExisted) {
        await FileSystem.deleteAsync?.(destinationUri, { idempotent: true }).catch(() => undefined);
      }
      throw nativeError;
    }
  }
}

export async function copyOriginalToAppStorage(
  sourceUri: string,
  ipId: number,
  internalFilename: string,
  space: PixorySpace = 'normal'
): Promise<string> {
  if (isDisallowedCopySourceUri(sourceUri)) {
    throw new Error('Unsupported or unsafe source file URI.');
  }
  await ensureAppDirectories(space);
  await ensureSourceFileExists(sourceUri);

  const ipOriginalsDir = buildIpScopedDir(getOriginalsDir(space), ipId);
  await ensureDirectoryExists(ipOriginalsDir);

  const destinationUri = joinPath(ipOriginalsDir, internalFilename);
  await copyFileWithContentUriFallback(sourceUri, destinationUri, 'original');

  return destinationUri;
}

export async function copyProfileAvatarToAppStorage(sourceUri: string): Promise<string> {
  if (isDisallowedCopySourceUri(sourceUri)) {
    throw new Error('Unsupported or unsafe source file URI.');
  }
  await ensureAppDirectories();
  await ensureSourceFileExists(sourceUri);

  const profileDir = getProfileDir();
  await ensureDirectoryExists(profileDir);

  const extension = getSafeExtension(getFileNameFromUri(sourceUri));
  const timestamp = new Date().toISOString().replace(/[-:.TZ]/g, '');
  const destinationUri = joinPath(profileDir, `profile_avatar_${timestamp}${extension}`);

  await copyFileWithContentUriFallback(sourceUri, destinationUri, 'avatar');

  return destinationUri;
}

export async function copyAiRoleAvatarToAppStorage(sourceUri: string, space: PixorySpace = 'normal'): Promise<string> {
  if (isDisallowedCopySourceUri(sourceUri)) {
    throw new Error('Unsupported or unsafe source file URI.');
  }
  await ensureAppDirectories(space);
  await ensureSourceFileExists(sourceUri);

  const avatarDir = getAiRoleAvatarsDir(space);
  await ensureDirectoryExists(avatarDir);

  const extension = getSafeExtension(getFileNameFromUri(sourceUri));
  const timestamp = new Date().toISOString().replace(/[-:.TZ]/g, '');
  const destinationUri = joinPath(avatarDir, `role_avatar_${timestamp}${extension}`);

  await copyFileWithContentUriFallback(sourceUri, destinationUri, 'role avatar');

  return destinationUri;
}

export async function getFileInfo(fileUri: string): Promise<ManagedFileInfo> {
  const fileInfo = await FileSystem.getInfoAsync(fileUri);
  const name = getFileNameFromUri(fileInfo.uri);
  const extensionMatch = /\.[A-Za-z0-9]+$/.exec(name);

  return {
    uri: fileInfo.uri,
    exists: fileInfo.exists,
    isDirectory: fileInfo.isDirectory,
    size: fileInfo.exists ? fileInfo.size : null,
    modificationTime: fileInfo.exists ? fileInfo.modificationTime : null,
    name,
    extension: extensionMatch ? extensionMatch[0].toLowerCase() : null,
  };
}

export async function deleteLocalFile(fileUri: string): Promise<void> {
  await FileSystem.deleteAsync(fileUri, { idempotent: true });
}

export async function ensureLocalDirectory(directoryUri: string): Promise<void> {
  await ensureDirectoryExists(directoryUri);
}

export function joinStoragePath(baseDir: string, childName: string): string {
  return joinPath(baseDir, childName);
}

export async function writeTextFile(fileUri: string, contents: string): Promise<void> {
  await FileSystem.writeAsStringAsync(fileUri, contents, {
    encoding: FileSystem.EncodingType.UTF8,
  });
}

export async function writeBase64File(fileUri: string, contents: string): Promise<void> {
  await FileSystem.writeAsStringAsync(fileUri, contents, {
    encoding: FileSystem.EncodingType.Base64,
  });
}

export async function copyLocalFile(sourceUri: string, destinationUri: string): Promise<void> {
  await copyFileWithContentUriFallback(sourceUri, destinationUri, 'local file');
}

export async function runFileStorageDevelopmentCheck(): Promise<FileStorageDevelopmentCheckResult> {
  await ensureAppDirectories();

  const originalsDir = getOriginalsDir();
  const thumbnailsDir = getThumbnailsDir();
  const exportsDir = getExportsDir();
  const tempDir = getTempDir();
  const sampleInternalFilename = generateInternalFilename('sample-image.png');

  const directories = await Promise.all(
    [
      { key: 'originals' as const, uri: originalsDir },
      { key: 'thumbnails' as const, uri: thumbnailsDir },
      { key: 'exports' as const, uri: exportsDir },
      { key: 'temp' as const, uri: tempDir },
    ].map(async ({ key, uri }) => {
      const info = await FileSystem.getInfoAsync(uri);
      return {
        key,
        uri,
        exists: info.exists && info.isDirectory,
      };
    })
  );

  return {
    appStorageRoot: getStorageRootDir('normal'),
    directories,
    sampleOriginalDestination: `${buildIpScopedDir(originalsDir, 1)}${sampleInternalFilename}`,
    sampleThumbnailDestination: `${buildIpScopedDir(thumbnailsDir, 1)}${sampleInternalFilename.replace(
      /\.png$/,
      '_thumb.png'
    )}`,
  };
}
