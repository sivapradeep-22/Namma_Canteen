-- Track B / Namma Canteen SQL Functions, Append-Only Audit Trigger & RLS Policies
-- Compatible with Blueprint v2.2 (FR-107, BR-01..BR-25, FR-H01..FR-H20)

-- 1. Append-only protection on audit_logs (FR-107)
CREATE OR REPLACE FUNCTION fn_prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % is forbidden', TG_OP
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON audit_logs;
CREATE TRIGGER trg_audit_logs_append_only
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW
EXECUTE FUNCTION fn_prevent_audit_log_mutation();

-- 2. Atomic daily token generator (FR-H10, NC-001 .. NC-999)
CREATE OR REPLACE FUNCTION fn_next_daily_token(
  p_canteen_id TEXT,
  p_token_date TEXT DEFAULT to_char(CURRENT_DATE, 'YYYY-MM-DD')
)
RETURNS TABLE(sequence_no INTEGER, token_text TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
  v_code TEXT;
  v_limit INTEGER;
  v_seq INTEGER;
BEGIN
  SELECT code, daily_token_limit INTO v_code, v_limit
  FROM canteens
  WHERE id = p_canteen_id AND is_active = TRUE;

  IF v_code IS NULL THEN
    RAISE EXCEPTION 'CANTEEN_INACTIVE: Canteen % is not active', p_canteen_id;
  END IF;

  INSERT INTO token_counters (canteen_id, token_date, last_sequence)
  VALUES (p_canteen_id, p_token_date, 1)
  ON CONFLICT (canteen_id, token_date)
  DO UPDATE SET last_sequence = token_counters.last_sequence + 1
  RETURNING last_sequence INTO v_seq;

  IF v_seq > LEAST(v_limit, 999) THEN
    RAISE EXCEPTION 'DAILY_TOKEN_LIMIT_REACHED: Daily token limit (%) reached', LEAST(v_limit, 999);
  END IF;

  RETURN QUERY SELECT v_seq, upper(v_code) || '-' || lpad(v_seq::TEXT, 3, '0');
END;
$$;

-- 3. Track B Wait-Time Estimator (FR-H13): 4 * activeOrdersAhead + 3 minutes
CREATE OR REPLACE FUNCTION fn_estimate_wait_minutes(p_stall_id TEXT)
RETURNS INTEGER
LANGUAGE sql
STABLE
AS $$
  SELECT (COUNT(*) FILTER (WHERE status IN ('received', 'accepted', 'preparing'))::INTEGER * 4) + 3
  FROM orders
  WHERE stall_id = p_stall_id;
$$;

-- 4. Lunch Check-In Validity Helper (FR-H02, BR-22)
CREATE OR REPLACE FUNCTION fn_is_lunch_checkin_valid(p_student_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM id_cards c
    CROSS JOIN system_settings s
    WHERE c.student_id = p_student_id
      AND c.is_frozen = FALSE
      AND c.last_check_in_at IS NOT NULL
      AND c.last_check_in_at >= NOW() - make_interval(hours => GREATEST(1, s.lunch_check_in_window_hours))
  );
$$;

-- 5. PostgreSQL Row-Level Security (RLS) policies aligned with Blueprint v2.2 Section 7 & 11
-- Note: Server connection sets app.current_user_id and app.current_user_role in scoped transactions;
-- when unset (direct admin/migrations/server maintenance), app_user defaults to empty and policy allows trusted backend role via current_setting('app.bypass_rls', true) = 'on'.
CREATE OR REPLACE FUNCTION fn_current_app_user_id()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '');
$$;

CREATE OR REPLACE FUNCTION fn_current_app_role()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_user_role', true), '');
$$;

ALTER TABLE wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE id_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE complaints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wallets_isolation_policy ON wallets;
CREATE POLICY wallets_isolation_policy ON wallets
  USING (
    COALESCE(current_setting('app.bypass_rls', true), 'on') = 'on'
    OR student_id = fn_current_app_user_id()
    OR fn_current_app_role() = 'admin'
  );

DROP POLICY IF EXISTS wallet_ledger_isolation_policy ON wallet_ledger;
CREATE POLICY wallet_ledger_isolation_policy ON wallet_ledger
  USING (
    COALESCE(current_setting('app.bypass_rls', true), 'on') = 'on'
    OR student_id = fn_current_app_user_id()
    OR fn_current_app_role() IN ('admin', 'staff')
  );

DROP POLICY IF EXISTS id_cards_isolation_policy ON id_cards;
CREATE POLICY id_cards_isolation_policy ON id_cards
  USING (
    COALESCE(current_setting('app.bypass_rls', true), 'on') = 'on'
    OR student_id = fn_current_app_user_id()
    OR fn_current_app_role() IN ('admin', 'staff')
  );

DROP POLICY IF EXISTS card_pins_strict_policy ON card_pins;
CREATE POLICY card_pins_strict_policy ON card_pins
  USING (
    COALESCE(current_setting('app.bypass_rls', true), 'on') = 'on'
  );

DROP POLICY IF EXISTS orders_isolation_policy ON orders;
CREATE POLICY orders_isolation_policy ON orders
  USING (
    COALESCE(current_setting('app.bypass_rls', true), 'on') = 'on'
    OR student_id = fn_current_app_user_id()
    OR fn_current_app_role() IN ('admin', 'staff')
  );

DROP POLICY IF EXISTS complaints_isolation_policy ON complaints;
CREATE POLICY complaints_isolation_policy ON complaints
  USING (
    COALESCE(current_setting('app.bypass_rls', true), 'on') = 'on'
    OR student_id = fn_current_app_user_id()
    OR fn_current_app_role() IN ('admin', 'staff')
  );
