-- A top-up is an intent until its owner confirms the simulation.
CREATE TABLE veo.wallet_topups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES veo.drivers(user_id),
  request_id text NOT NULL,
  amount integer NOT NULL CHECK (amount BETWEEN 10000 AND 5000000),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  credited_at timestamptz,
  UNIQUE (driver_id,request_id)
);
CREATE INDEX wallet_user_time ON veo.wallet_entries(user_id,created_at DESC);
-- Keep the payment reference on cancellation. A real bank refund needs reconciliation.
ALTER TABLE veo.trips ADD COLUMN refund_status text CHECK (refund_status IN ('reversed','pending')),
  ADD COLUMN refund_requested_at timestamptz;
ALTER TABLE veo.trips ADD COLUMN payment_simulated boolean NOT NULL DEFAULT false,
  ADD COLUMN legacy_payment boolean NOT NULL DEFAULT false;
UPDATE veo.trips SET legacy_payment=true
 WHERE payment_method='transfer' AND paid_at IS NULL AND status IN ('completed','in_progress');
UPDATE veo.trips SET paid_at=now(),payment_ref='COVERED'
 WHERE status IN ('searching','assigned','arrived') AND payment_method='transfer'
   AND fare=discount_vnd AND paid_at IS NULL;
