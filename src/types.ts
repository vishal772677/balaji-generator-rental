export type GeneratorSizeGroup = 'Small' | 'Medium' | 'Heavy';

export type QueryLeadStatus = 'New' | 'Contacted' | 'Confirmed' | 'Closed';

export interface GeneratorOption {
  id: string;
  name: string;
  kva: number;
  sizeGroup: GeneratorSizeGroup;
  fuelType: string;
  phase: 'Single-Phase 240V' | 'Three-Phase 400V';
  dailyRate: number;
  noiseLevelDb: number;
  fuelTankLiters: number;
  bestFor: string;
  imageUrl: string;
  summary: string;
}

export interface BookingQueryInput {
  customerName: string;
  phone: string;
  email: string;
  siteAddress: string;
  generatorId: string;
  quantity: number;
  startDate: string;
  endDate: string;
  message: string;
}

export interface BookingQueryRecord extends BookingQueryInput {
  queryId: string;
  createdAt: string;
  generatorName: string;
  generatorKva: number;
  days: number;
  estimatedTotal: number;
  status: QueryLeadStatus;
  savedToSheet: boolean;
  sheetError?: string;
}

export interface OwnerSessionInfo {
  id: string;
  deviceLabel: string;
  ipMasked: string;
  createdAt: string;
  lastActivityAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface SecurityAuditEvent {
  id: string;
  timestamp: string;
  action: string;
  outcome: 'success' | 'warning' | 'blocked';
  detail: string;
  ipMasked: string;
}

export interface OwnerSecuritySummary {
  envPasscodeActive: boolean;
  idleTimeoutMinutes: number;
  maxSessionHours: number;
  maxFailedAttempts: number;
  sessions: OwnerSessionInfo[];
  auditLog: SecurityAuditEvent[];
}

export interface OwnerDashboardData {
  sheetConnected: boolean;
  sheetName: string | null;
  sheetUrlPreview: string | null;
  useServerEnv: boolean;
  queries: BookingQueryRecord[];
  catalog: GeneratorOption[];
  security: OwnerSecuritySummary;
}

export interface OwnerAuthStatus {
  needsSetup: boolean;
  envPasscodeActive: boolean;
  locked?: boolean;
  retryAfterSec?: number;
}

