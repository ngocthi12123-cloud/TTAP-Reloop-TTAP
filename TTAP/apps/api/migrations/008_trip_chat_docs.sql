-- Chat tài xế ↔ khách trong chuyến; ảnh giấy tờ tài xế tải lên khi đăng ký
CREATE TABLE veo.trip_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id     uuid NOT NULL REFERENCES veo.trips(id),
  sender_id   uuid NOT NULL REFERENCES veo.users(id),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz
);
CREATE INDEX trip_messages_trip_idx ON veo.trip_messages (trip_id, created_at);

CREATE TABLE veo.driver_documents (
  user_id      uuid NOT NULL REFERENCES veo.users(id),
  kind         text NOT NULL CHECK (kind IN ('id_front', 'id_back', 'license', 'vehicle_reg', 'portrait')),
  file         text NOT NULL,            -- tệp đã mã hóa (lib/crypto)
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);
