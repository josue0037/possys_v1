-- R2: emparejamiento persistente y reserva exclusiva por estación.
ALTER TABLE stations
 ADD COLUMN pair_code char(6) UNIQUE CHECK (pair_code ~ '^\d{6}$'),
 ADD COLUMN pair_expires_at timestamptz,
 ADD COLUMN pair_consumed boolean NOT NULL DEFAULT false,
 ADD COLUMN reserved_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
 ADD COLUMN request_id uuid REFERENCES trainer_requests(id) ON DELETE SET NULL,
 ADD COLUMN ticket_id uuid REFERENCES station_tickets(id) ON DELETE SET NULL,
 ADD COLUMN reservation_expires_at timestamptz;
ALTER TABLE trainer_requests ADD COLUMN station_id uuid REFERENCES stations(id);
CREATE UNIQUE INDEX station_one_open_ticket ON station_tickets(station_id)
 WHERE station_id IS NOT NULL AND status IN ('waiting','claimed');
CREATE UNIQUE INDEX station_one_pending_request ON trainer_requests(station_id)
 WHERE station_id IS NOT NULL AND status='pending';
INSERT INTO _migrations(id,name) VALUES(9,'009_station_pairing');
