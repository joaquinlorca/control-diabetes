export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      carelink_metric_snapshots: {
        Row: {
          above_pct: number | null
          average_sg: number | null
          below_pct: number | null
          captured_at: string
          source: string
          time_in_range_pct: number | null
          user_id: string
        }
        Insert: {
          above_pct?: number | null
          average_sg?: number | null
          below_pct?: number | null
          captured_at: string
          source?: string
          time_in_range_pct?: number | null
          user_id: string
        }
        Update: {
          above_pct?: number | null
          average_sg?: number | null
          below_pct?: number | null
          captured_at?: string
          source?: string
          time_in_range_pct?: number | null
          user_id?: string
        }
        Relationships: []
      }
      consent_records: {
        Row: {
          accepted_at: string
          id: number
          user_id: string
          version: string
        }
        Insert: {
          accepted_at?: string
          id?: never
          user_id: string
          version: string
        }
        Update: {
          accepted_at?: string
          id?: never
          user_id?: string
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "consent_records_version_fkey"
            columns: ["version"]
            isOneToOne: false
            referencedRelation: "consent_versions"
            referencedColumns: ["version"]
          },
        ]
      }
      consent_versions: {
        Row: {
          published_at: string
          summary: string
          version: string
        }
        Insert: {
          published_at?: string
          summary: string
          version: string
        }
        Update: {
          published_at?: string
          summary?: string
          version?: string
        }
        Relationships: []
      }
      context_tags: {
        Row: {
          created_at: string
          end_at: string | null
          id: string
          kind: string
          note: string | null
          start_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          end_at?: string | null
          id?: string
          kind: string
          note?: string | null
          start_at: string
          user_id?: string
        }
        Update: {
          created_at?: string
          end_at?: string | null
          id?: string
          kind?: string
          note?: string | null
          start_at?: string
          user_id?: string
        }
        Relationships: []
      }
      daily_summaries: {
        Row: {
          analytics_version: string
          computed_at: string
          coverage_pct: number | null
          day: string
          metrics: Json
          timezone: string
          user_id: string
        }
        Insert: {
          analytics_version: string
          computed_at?: string
          coverage_pct?: number | null
          day: string
          metrics: Json
          timezone: string
          user_id: string
        }
        Update: {
          analytics_version?: string
          computed_at?: string
          coverage_pct?: number | null
          day?: string
          metrics?: Json
          timezone?: string
          user_id?: string
        }
        Relationships: []
      }
      device_events: {
        Row: {
          kind: string
          suspended: boolean | null
          ts: string
          user_id: string
        }
        Insert: {
          kind: string
          suspended?: boolean | null
          ts: string
          user_id: string
        }
        Update: {
          kind?: string
          suspended?: boolean | null
          ts?: string
          user_id?: string
        }
        Relationships: []
      }
      glucose_readings: {
        Row: {
          mg_dl: number
          sensor_state: string | null
          ts: string
          user_id: string
        }
        Insert: {
          mg_dl: number
          sensor_state?: string | null
          ts: string
          user_id: string
        }
        Update: {
          mg_dl?: number
          sensor_state?: string | null
          ts?: string
          user_id?: string
        }
        Relationships: []
      }
      insight_log: {
        Row: {
          delivered_at: string | null
          first_seen_at: string
          insight_key: string
          user_id: string
        }
        Insert: {
          delivered_at?: string | null
          first_seen_at?: string
          insight_key: string
          user_id?: string
        }
        Update: {
          delivered_at?: string | null
          first_seen_at?: string
          insight_key?: string
          user_id?: string
        }
        Relationships: []
      }
      insulin_events: {
        Row: {
          activation_type: string | null
          completed: boolean | null
          kind: string
          programmed_units: number | null
          ts: string
          units: number
          user_id: string
        }
        Insert: {
          activation_type?: string | null
          completed?: boolean | null
          kind: string
          programmed_units?: number | null
          ts: string
          units: number
          user_id: string
        }
        Update: {
          activation_type?: string | null
          completed?: boolean | null
          kind?: string
          programmed_units?: number | null
          ts?: string
          units?: number
          user_id?: string
        }
        Relationships: []
      }
      meal_annotations: {
        Row: {
          carbs_estimate_g: number | null
          created_at: string
          description: string
          high_fat_protein: boolean | null
          id: string
          source: string
          ts: string
          user_id: string
        }
        Insert: {
          carbs_estimate_g?: number | null
          created_at?: string
          description: string
          high_fat_protein?: boolean | null
          id?: string
          source: string
          ts: string
          user_id?: string
        }
        Update: {
          carbs_estimate_g?: number | null
          created_at?: string
          description?: string
          high_fat_protein?: boolean | null
          id?: string
          source?: string
          ts?: string
          user_id?: string
        }
        Relationships: []
      }
      meal_markers: {
        Row: {
          carbs_g: number
          ts: string
          user_id: string
        }
        Insert: {
          carbs_g: number
          ts: string
          user_id: string
        }
        Update: {
          carbs_g?: number
          ts?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          infusion_set_change_days: number | null
          target_high: number
          target_low: number
          timezone: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          infusion_set_change_days?: number | null
          target_high?: number
          target_low?: number
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          infusion_set_change_days?: number | null
          target_high?: number
          target_low?: number
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      pump_status_snapshots: {
        Row: {
          active_insulin_units: number | null
          captured_at: string
          conduit_battery_pct: number | null
          conduit_in_range: boolean | null
          device_data_at: string | null
          last_sg_at: string | null
          last_sg_mg_dl: number | null
          last_sg_trend: string | null
          pump_battery_pct: number | null
          pump_comm_ok: boolean | null
          pump_suspended: boolean | null
          readiness_state: string | null
          reservoir_pct: number | null
          reservoir_units: number | null
          sensor_remaining_min: number | null
          sensor_state: string | null
          shield_state: string | null
          user_id: string
        }
        Insert: {
          active_insulin_units?: number | null
          captured_at: string
          conduit_battery_pct?: number | null
          conduit_in_range?: boolean | null
          device_data_at?: string | null
          last_sg_at?: string | null
          last_sg_mg_dl?: number | null
          last_sg_trend?: string | null
          pump_battery_pct?: number | null
          pump_comm_ok?: boolean | null
          pump_suspended?: boolean | null
          readiness_state?: string | null
          reservoir_pct?: number | null
          reservoir_units?: number | null
          sensor_remaining_min?: number | null
          sensor_state?: string | null
          shield_state?: string | null
          user_id: string
        }
        Update: {
          active_insulin_units?: number | null
          captured_at?: string
          conduit_battery_pct?: number | null
          conduit_in_range?: boolean | null
          device_data_at?: string | null
          last_sg_at?: string | null
          last_sg_mg_dl?: number | null
          last_sg_trend?: string | null
          pump_battery_pct?: number | null
          pump_comm_ok?: boolean | null
          pump_suspended?: boolean | null
          readiness_state?: string | null
          reservoir_pct?: number | null
          reservoir_units?: number | null
          sensor_remaining_min?: number | null
          sensor_state?: string | null
          shield_state?: string | null
          user_id?: string
        }
        Relationships: []
      }
      sync_state: {
        Row: {
          last_attempt_at: string | null
          last_seen_at: string | null
          last_synced_at: string | null
          status: string
          sync_requested_at: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          last_attempt_at?: string | null
          last_seen_at?: string | null
          last_synced_at?: string | null
          status?: string
          sync_requested_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          last_attempt_at?: string | null
          last_seen_at?: string | null
          last_synced_at?: string | null
          status?: string
          sync_requested_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      cancel_my_onboarding: { Args: never; Returns: undefined }
      delete_my_account: { Args: never; Returns: undefined }
      disconnect_my_carelink: { Args: never; Returns: undefined }
      mcp_touch: { Args: { p_request_sync?: boolean }; Returns: Json }
      my_onboarding_status: { Args: never; Returns: Json }
      playground_take: { Args: { p_ip_hash: string }; Returns: Json }
      record_consent: { Args: { p_version: string }; Returns: string }
      request_carelink_link: { Args: { p_username: string }; Returns: Json }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

