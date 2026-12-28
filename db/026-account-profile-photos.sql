CREATE TABLE account_profile_photos (
    user_id uuid PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
    version uuid NOT NULL UNIQUE,
    image bytea NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 262144)
);
