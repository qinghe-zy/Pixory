import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';
import nacl from 'tweetnacl';

const UID_KEY = 'pixory.uid.current';
const UID_RAW_KEY = 'pixory.uid.raw';
const UID_SIG_KEY = 'pixory.uid.sig';
const SERVER_URL = 'https://mist01.com/api/get_id';

// 服务器的公钥 (用于验签防伪)
const PUBLIC_KEY_BASE64 = 'crai188MQ628GExSVjOhQGvGdEuOiwIktMFCrwtcfpw=';

let fetchPromise: Promise<string | null> | null = null;

function base64ToUint8Array(base64: string): Uint8Array {
  const binaryStr = atob(base64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

function stringToUint8Array(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i);
  }
  return bytes;
}

const MAX_IDENTITY_FILE_BASE64_LENGTH = 16384;
const MAX_IDENTITY_FIELD_LENGTH = 128;

export class UidService {
  static getUid(): Promise<string | null> {
    if (fetchPromise) {
      return fetchPromise;
    }
    fetchPromise = this._getUid().then((res) => {
      if (res === null) {
        fetchPromise = null;
      }
      return res;
    });
    return fetchPromise;
  }

  private static async _getUid(): Promise<string | null> {
    try {
      let uid = await SecureStore.getItemAsync(UID_KEY);
      



      if (!uid) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);
        
        const response = await fetch(SERVER_URL, { signal: controller.signal });
        clearTimeout(timeoutId);
        
        const data = await response.json();
        
        if (data && data.success && data.id) {
          uid = data.id;
          await SecureStore.setItemAsync(UID_KEY, String(uid));
          if (data.raw !== undefined) {
            await SecureStore.setItemAsync(UID_RAW_KEY, data.raw.toString());
          }
          if (data.signature) {
            await SecureStore.setItemAsync(UID_SIG_KEY, data.signature);
          }
        }
      }
      return uid;
    } catch (e) {
      console.warn('Failed to fetch or read UID:', e);
      return null;
    }
  }

  static async exportIdentity(destinationDirUri: string): Promise<string> {
    const id = await SecureStore.getItemAsync(UID_KEY);
    const raw = await SecureStore.getItemAsync(UID_RAW_KEY);
    const sig = await SecureStore.getItemAsync(UID_SIG_KEY);

    if (!id || !raw || !sig) {
      throw new Error(`Identity incomplete (id: ${!!id}, raw: ${!!raw}, sig: ${!!sig}). Cannot export.`);
    }

    const payload = JSON.stringify({ id, raw, signature: sig });
    const base64Payload = btoa(payload);
    // Double-encode strictly ASCII payload for SAF Base64 write so ZERO temp credential file is created in cacheDirectory
    const safBase64Content = btoa(base64Payload);
    const safeRawSegment = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'credential';

    const { StorageAccessFramework } = FileSystem;
    const destUri = await StorageAccessFramework.createFileAsync(
      destinationDirUri,
      `identity_${safeRawSegment}.pixoryid`,
      'application/octet-stream'
    );

    await FileSystem.writeAsStringAsync(destUri, safBase64Content, {
      encoding: FileSystem.EncodingType.Base64,
    });

    return destUri;
  }

  static async importIdentity(fileUri: string): Promise<boolean> {
    try {
      const base64Payload = (await FileSystem.readAsStringAsync(fileUri)).trim();
      if (!base64Payload || base64Payload.length > MAX_IDENTITY_FILE_BASE64_LENGTH) {
        throw new Error('Identity file size out of safe bounds.');
      }

      const payloadStr = atob(base64Payload);
      const parsed: unknown = JSON.parse(payloadStr);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Invalid identity file format.');
      }

      const payload = parsed as Record<string, unknown>;
      const rawValue = payload.raw;
      const idValue = payload.id;
      const sigValue = payload.signature;

      if (
        typeof idValue !== 'string' ||
        idValue.trim().length === 0 ||
        idValue.length > MAX_IDENTITY_FIELD_LENGTH ||
        !/^[\x21-\x7E]+$/.test(idValue)
      ) {
        throw new Error('Invalid identity id field.');
      }
      if (
        (typeof rawValue !== 'string' && typeof rawValue !== 'number') ||
        String(rawValue).trim().length === 0 ||
        String(rawValue).length > MAX_IDENTITY_FIELD_LENGTH
      ) {
        throw new Error('Invalid identity raw field.');
      }
      if (typeof sigValue !== 'string' || sigValue.length === 0 || sigValue.length > 256) {
        throw new Error('Invalid identity signature field.');
      }

      const rawStr = String(rawValue);
      const publicKey = base64ToUint8Array(PUBLIC_KEY_BASE64);
      const signature = base64ToUint8Array(sigValue);
      if (signature.length !== nacl.sign.signatureLength) {
        throw new Error('Invalid Ed25519 signature byte length.');
      }
      const message = stringToUint8Array(rawStr);

      const isValid = nacl.sign.detached.verify(message, signature, publicKey);
      if (!isValid) {
        throw new Error('Signature verification failed! Fake identity detected.');
      }

      await SecureStore.setItemAsync(UID_KEY, idValue);
      await SecureStore.setItemAsync(UID_RAW_KEY, rawStr);
      await SecureStore.setItemAsync(UID_SIG_KEY, sigValue);

      fetchPromise = null;
      return true;
    } catch (e) {
      console.error('Import identity failed:', e);
      return false;
    }
  }
}
