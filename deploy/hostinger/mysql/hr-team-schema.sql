CREATE TABLE IF NOT EXISTS ihe_hr_steps (
 user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 phase VARCHAR(12) NOT NULL, item VARCHAR(32) NOT NULL, done TINYINT NOT NULL,
 changed_by CHAR(36) NOT NULL, changed_at DATETIME(6) NOT NULL,
 PRIMARY KEY(user_id,phase,item)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS ihe_hr_expiry (
 document_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 expires DATE NOT NULL, next_notice DATE NULL, updated_by CHAR(36) NOT NULL,
 KEY ihe_due(next_notice,document_id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS ihe_job_status (
 job_name VARCHAR(48) PRIMARY KEY, checked_at DATETIME(6) NOT NULL,
 last_success DATETIME(6) NULL, failures INT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB;
