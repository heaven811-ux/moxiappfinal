# Security Specification (Payload-First TDD) — MotoYa

## 1. Data Invariants
1. **PII Isolation**: User documents in `/users/{userId}` contain `email`, `phone`, and `documentNumber`. Only `request.auth.uid == userId` may `get`, `create`, or `update` their own document; `list` is strictly denied.
2. **Mutual Database Registration Required**: A ride in `/rides/{rideId}` can ONLY be created when:
   - The passenger has a registered profile at `/users/{request.auth.uid}`.
   - The target motorcycle plate exists at `/plates/{plate}` and `isAvailable == true`.
   - The `driverUid`, `baseFare`, and `ratePerMinute` match the authoritative `/plates/{plate}` record.
3. **Participant-Only Ride Access**: Only `passengerUid` or `driverUid` can `get`, `list`, or `update` a document in `/rides/{rideId}`.
4. **Immutable Ownership & Tariffs**: `uid`, `driverUid`, `passengerUid`, `plate`, `baseFare`, `ratePerMinute`, `startedAt`, and `createdAt` can never be mutated after creation.
5. **Terminal State Locking**: Once a ride reaches `status == 'completed'` or `status == 'cancelled'`, no further updates to `/rides/{rideId}` are permitted.
6. **Strict Server Timestamps**: All `createdAt`, `updatedAt`, `startedAt`, and `endedAt` fields must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create `/users/{uid}` -> `PERMISSION_DENIED`.
2. **Cross-User PII Read**: Authenticated user B tries `get(/users/userA)` -> `PERMISSION_DENIED`.
3. **Users Collection Scrape**: Authenticated user tries `list(/users)` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection on Plate**: Driver creates `/plates/ABC12D` with extra ghost field `isVerifiedAdmin: true` -> `PERMISSION_DENIED`.
5. **Plate Hijack / Identity Spoofing**: User B tries to create `/plates/XYZ99A` with `driverUid: "userA"` -> `PERMISSION_DENIED`.
6. **Unregistered Passenger Ride Attempt**: Authenticated user with NO `/users/{uid}` document tries to create `/rides/ride_1` -> `PERMISSION_DENIED`.
7. **Unregistered Plate Ride Attempt**: Registered passenger tries to create `/rides/ride_2` for nonexistent plate `FAKE99` -> `PERMISSION_DENIED`.
8. **Tariff Tampering on Ride Start**: Passenger tries to start a ride on plate `ABC12D` with `ratePerMinute: 1` instead of the plate's registered tariff -> `PERMISSION_DENIED`.
9. **Client Timestamp Forgery**: Passenger tries to create `/rides/ride_3` with a past `startedAt` timestamp instead of `request.time` -> `PERMISSION_DENIED`.
10. **Third-Party Ride Snooping**: User C (neither passenger nor driver) tries `get(/rides/ride_1)` or `list(/rides)` -> `PERMISSION_DENIED`.
11. **Terminal State Re-opening**: Driver or passenger tries to update a ride whose existing `status` is `'completed'` back to `'active'` -> `PERMISSION_DENIED`.
12. **ID Poisoning**: User tries to create `/plates/ABC12D...` with a 1500-char ID or invalid characters -> `PERMISSION_DENIED`.
