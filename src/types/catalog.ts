export interface Musician {
  id?: number;
  role: string;
  name: string;
  tracks?: string | null;
  sort_order: number;
}

export interface Song {
  id?: number;
  disc_number: number;
  track_no: string;
  title_gr: string;
  title_en: string;
  execution_type: string;
  duration_min: number | null;
  duration_sec: number | null;
  total_seconds: number;
  full_track: boolean;
  pot_pouri: boolean;
  isrc_code: string;
  iswc_code: string;
  autodia_code: string;
  composer_gr: string;
  composer_en: string;
  songwriter_gr: string;
  songwriter_en: string;
  digital_web_link: string;
  singer_gr: string;
  singer_en: string;
  aepi_percent: number | null;
  final_aepi_percent: number | null;
  notes: string;
  lyrics: string;
  sort_order: number;
}

export interface Album {
  id?: number;
  barcode: string;
  catalog_number: string;
  label: string;
  phonographic_company: string;
  format: string;
  album_artist: string;
  featured_artists: string;
  album_title: string;
  album_time: string;
  total_seconds: number;
  release_date: string;
  return_date?: string;
  album_music_category: string;
  producer: string;
  production_company: string;
  print_design: string;
  cd_digital_playlist_link: string;
  physical_product_web_link: string;
  notes: string;
  musicians: Musician[];
  songs: Song[];
  created_at?: string;
  updated_at?: string;
}

export interface AlbumSummary {
  id: number;
  barcode: string;
  catalog_number: string;
  label: string;
  format: string;
  album_artist: string;
  album_title: string;
  album_time: string;
  total_seconds: number;
  release_date: string;
  album_music_category: string;
  producer: string;
  track_count: number;
  full_track_count: number;
  pot_pouri_count: number;
  musician_count: number;
  disc_count?: number;
  created_at?: string;
  updated_at?: string;
}

export interface MysqlConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  autoConnect: boolean;
}

export interface SqliteConfig {
  filePath: string;
}

export interface DbStatus {
  mode: 'sqlite' | 'mysql' | 'local';
  connected: boolean;
  host?: string;
  port?: number;
  database?: string;
  sqlitePath?: string;
  sqliteAlbumCount?: number;
  sqliteSongCount?: number;
  error?: string;
  albumCount: number;
  songCount: number;
  autoConnect: boolean;
}

export interface AdditiveSyncResult {
  imported: number;
  inserted: number;
  updated: number;
  skipped: number;
  failed: number;
  totalLocal: number;
  errors: Array<{
    album_title: string;
    catalog_number: string;
    error: string;
  }>;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  songErrors: Record<number, string[]>;
}

export type VersionCheckStatus = 'up-to-date' | 'outdated' | 'unconfigured' | 'error';

export interface ReleaseAssetInfo {
  name: string;
  downloadUrl: string;
  size?: number;
}

export interface VersionCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  isOutdated: boolean;
  status: VersionCheckStatus;
  repo: string;
  checkOnStartup: boolean;
  releaseName?: string;
  releaseUrl?: string;
  publishedAt?: string;
  releaseNotes?: string;
  assets?: ReleaseAssetInfo[];
  checkedAt: string;
  error?: string;
}

