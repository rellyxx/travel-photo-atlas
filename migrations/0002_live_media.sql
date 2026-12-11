-- Preexisting rows continue to use original/thumbnail objects.
ALTER TABLE photos ADD COLUMN image_type TEXT;
ALTER TABLE photos ADD COLUMN motion_type TEXT;
ALTER TABLE photos ADD COLUMN has_playback INTEGER NOT NULL DEFAULT 0 CHECK (has_playback IN (0,1));
