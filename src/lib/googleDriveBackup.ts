import type { GoogleDriveBackupFile } from '../types/dvswitch';
import { clearGoogleDriveToken } from './googleDriveAuth';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
export const GOOGLE_DRIVE_BACKUP_FOLDER = 'DVSwitch-Backups';

async function driveFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers ?? {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearGoogleDriveToken();
    throw new Error('Google Drive session expired. Please sign in with Google again.');
  }
  return res;
}

export async function ensureGoogleDriveBackupFolder(accessToken: string): Promise<string> {
  const q = encodeURIComponent(
    `mimeType='application/vnd.google-apps.folder' and name='${GOOGLE_DRIVE_BACKUP_FOLDER}' and trashed=false`
  );
  const searchRes = await driveFetch(
    `${DRIVE_API_BASE}/files?q=${q}&fields=files(id,name)&pageSize=5`,
    accessToken
  );
  if (!searchRes.ok) {
    const errText = await searchRes.text().catch(() => '');
    throw new Error(`Google Drive folder lookup failed (${searchRes.status}): ${errText.slice(0, 160)}`);
  }
  const searchData = (await searchRes.json()) as { files?: { id: string; name: string }[] };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0].id;
  }

  const createRes = await driveFetch(`${DRIVE_API_BASE}/files?fields=id,name`, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: GOOGLE_DRIVE_BACKUP_FOLDER,
      mimeType: 'application/vnd.google-apps.folder',
      description: 'Backups created by DVSwitch Console (AllStarLink, DVSwitch, Piper Announcements)',
    }),
  });
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`Could not create ${GOOGLE_DRIVE_BACKUP_FOLDER} folder (${createRes.status}): ${errText.slice(0, 160)}`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function listGoogleDriveBackups(
  accessToken: string
): Promise<{ folderId: string; files: GoogleDriveBackupFile[] }> {
  const folderId = await ensureGoogleDriveBackupFolder(accessToken);
  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  const fields = encodeURIComponent('files(id,name,size,modifiedTime,description)');
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files?q=${q}&orderBy=modifiedTime%20desc&fields=${fields}&pageSize=50`,
    accessToken
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Unable to list Google Drive backups (${res.status}): ${errText.slice(0, 160)}`);
  }
  const data = (await res.json()) as {
    files?: {
      id: string;
      name: string;
      size?: string;
      modifiedTime?: string;
      description?: string;
    }[];
  };
  const files: GoogleDriveBackupFile[] = (data.files ?? [])
    .filter((f) => f.name.endsWith('.dvsbak.gz'))
    .map((f) => ({
      id: f.id,
      name: f.name,
      sizeBytes: Number(f.size ?? 0) || 0,
      modifiedTime: f.modifiedTime || new Date().toISOString(),
      description: f.description,
    }));
  return { folderId, files };
}

export async function uploadBackupBlobToGoogleDrive(
  accessToken: string,
  folderId: string,
  filename: string,
  blob: Blob,
  description: string
): Promise<GoogleDriveBackupFile> {
  const metadata = {
    name: filename,
    parents: [folderId],
    mimeType: 'application/gzip',
    description,
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', blob, filename);

  const res = await driveFetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,size,modifiedTime,description`,
    accessToken,
    {
      method: 'POST',
      body: form,
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive upload failed (${res.status}): ${errText.slice(0, 160)}`);
  }
  const uploaded = (await res.json()) as {
    id: string;
    name: string;
    size?: string;
    modifiedTime?: string;
    description?: string;
  };
  return {
    id: uploaded.id,
    name: uploaded.name,
    sizeBytes: Number(uploaded.size ?? blob.size) || blob.size,
    modifiedTime: uploaded.modifiedTime || new Date().toISOString(),
    description: uploaded.description,
  };
}

export async function downloadGoogleDriveBackup(
  accessToken: string,
  fileId: string
): Promise<ArrayBuffer> {
  const safeId = encodeURIComponent(fileId);
  const res = await driveFetch(`${DRIVE_API_BASE}/files/${safeId}?alt=media`, accessToken);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive download failed (${res.status}): ${errText.slice(0, 160)}`);
  }
  return await res.arrayBuffer();
}

export async function deleteGoogleDriveBackup(
  accessToken: string,
  fileId: string
): Promise<void> {
  const safeId = encodeURIComponent(fileId);
  const res = await driveFetch(`${DRIVE_API_BASE}/files/${safeId}`, accessToken, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 204) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive delete failed (${res.status}): ${errText.slice(0, 160)}`);
  }
}
