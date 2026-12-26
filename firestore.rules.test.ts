// Security Rules Verification Specification for MotoYa (Dirty Dozen Cases)
// Intended for @firebase/rules-unit-testing verification against firestore.rules.

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unverified Email Write on /users/{uid}', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Cross-User PII Read on /users/{otherUid}', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Users Collection List Scrape', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Shadow Field Injection on /plates/{plateId}', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Plate Identity Spoofing (driverUid mismatch)', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Unregistered Passenger Ride Creation', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Unregistered Plate Ride Creation', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Tariff Tampering on Ride Creation', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Backdated startedAt Timestamp Forgery', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Third-Party Ride Read / List Snooping', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Terminal Ride State Re-opening (completed -> active)', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Document ID Poisoning (>128 chars or invalid regex)', expected: 'PERMISSION_DENIED' },
] as const;
