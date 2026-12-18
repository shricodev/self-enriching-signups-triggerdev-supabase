export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      enrichment_events: {
        Row: {
          created_at: string
          enrichment_attempt: number
          enrichment_version: number
          id: number
          message: string
          signup_id: string
          trigger_run_id: string | null
          type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enrichment_attempt: number
          enrichment_version: number
          id?: never
          message: string
          signup_id: string
          trigger_run_id?: string | null
          type: string
        }
        Update: {
          created_at?: string
          enrichment_attempt?: number
          enrichment_version?: number
          id?: never
          message?: string
          signup_id?: string
          trigger_run_id?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "enrichment_events_signup_id_fkey"
            columns: ["signup_id"]
            isOneToOne: false
            referencedRelation: "signups"
            referencedColumns: ["id"]
          },
        ]
      }
      enrichment_runs: {
        Row: {
          company_error: string | null
          company_result: Json | null
          company_status: Database["public"]["Enums"]["research_status"]
          created_at: string
          enrichment_attempt: number
          enrichment_version: number
          error: string | null
          finished_at: string | null
          id: string
          person_error: string | null
          person_result: Json | null
          person_status: Database["public"]["Enums"]["research_status"]
          qualification: Json | null
          signup_id: string
          stage: Database["public"]["Enums"]["enrichment_stage"]
          started_at: string
          trigger_run_id: string | null
          trigger_run_url: string | null
          updated_at: string
          usage: Json | null
        }
        ComputedFields: never
        Insert: {
          company_error?: string | null
          company_result?: Json | null
          company_status?: Database["public"]["Enums"]["research_status"]
          created_at?: string
          enrichment_attempt: number
          enrichment_version: number
          error?: string | null
          finished_at?: string | null
          id?: string
          person_error?: string | null
          person_result?: Json | null
          person_status?: Database["public"]["Enums"]["research_status"]
          qualification?: Json | null
          signup_id: string
          stage?: Database["public"]["Enums"]["enrichment_stage"]
          started_at?: string
          trigger_run_id?: string | null
          trigger_run_url?: string | null
          updated_at?: string
          usage?: Json | null
        }
        Update: {
          company_error?: string | null
          company_result?: Json | null
          company_status?: Database["public"]["Enums"]["research_status"]
          created_at?: string
          enrichment_attempt?: number
          enrichment_version?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          person_error?: string | null
          person_result?: Json | null
          person_status?: Database["public"]["Enums"]["research_status"]
          qualification?: Json | null
          signup_id?: string
          stage?: Database["public"]["Enums"]["enrichment_stage"]
          started_at?: string
          trigger_run_id?: string | null
          trigger_run_url?: string | null
          updated_at?: string
          usage?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "enrichment_runs_signup_id_fkey"
            columns: ["signup_id"]
            isOneToOne: false
            referencedRelation: "signups"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_reviews: {
        Row: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          enrichment_attempt: number
          enrichment_version: number
          expires_at: string
          id: string
          signup_id: string
          status: Database["public"]["Enums"]["review_status"]
          trigger_run_id: string
          updated_at: string
          wait_token_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          enrichment_attempt: number
          enrichment_version: number
          expires_at: string
          id?: string
          signup_id: string
          status?: Database["public"]["Enums"]["review_status"]
          trigger_run_id: string
          updated_at?: string
          wait_token_id: string
        }
        Update: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          enrichment_attempt?: number
          enrichment_version?: number
          expires_at?: string
          id?: string
          signup_id?: string
          status?: Database["public"]["Enums"]["review_status"]
          trigger_run_id?: string
          updated_at?: string
          wait_token_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_reviews_signup_id_fkey"
            columns: ["signup_id"]
            isOneToOne: false
            referencedRelation: "signups"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_notifications: {
        Row: {
          attempts: number
          channel: string
          created_at: string
          enrichment_version: number
          error: string | null
          id: string
          sent_at: string | null
          signup_id: string
          status: Database["public"]["Enums"]["notification_status"]
          trigger_run_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          channel?: string
          created_at?: string
          enrichment_version: number
          error?: string | null
          id?: string
          sent_at?: string | null
          signup_id: string
          status?: Database["public"]["Enums"]["notification_status"]
          trigger_run_id?: string | null
          updated_at?: string
        }
        Update: {
          attempts?: number
          channel?: string
          created_at?: string
          enrichment_version?: number
          error?: string | null
          id?: string
          sent_at?: string | null
          signup_id?: string
          status?: Database["public"]["Enums"]["notification_status"]
          trigger_run_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_notifications_signup_id_fkey"
            columns: ["signup_id"]
            isOneToOne: false
            referencedRelation: "signups"
            referencedColumns: ["id"]
          },
        ]
      }
      signups: {
        Row: {
          classification:
            | Database["public"]["Enums"]["lead_classification"]
            | null
          company_name: string
          company_website: string | null
          created_at: string
          email: string
          enriched_at: string | null
          enrichment: Json | null
          enrichment_attempt: number
          enrichment_error: string | null
          enrichment_status: Database["public"]["Enums"]["enrichment_status"]
          enrichment_version: number
          fit_score: number | null
          full_name: string
          id: string
          job_title: string | null
          research_confidence:
            | Database["public"]["Enums"]["research_confidence"]
            | null
          trigger_run_id: string | null
          updated_at: string
          use_case: string
        }
        ComputedFields: never
        Insert: {
          classification?:
            | Database["public"]["Enums"]["lead_classification"]
            | null
          company_name: string
          company_website?: string | null
          created_at?: string
          email: string
          enriched_at?: string | null
          enrichment?: Json | null
          enrichment_attempt?: number
          enrichment_error?: string | null
          enrichment_status?: Database["public"]["Enums"]["enrichment_status"]
          enrichment_version?: number
          fit_score?: number | null
          full_name: string
          id?: string
          job_title?: string | null
          research_confidence?:
            | Database["public"]["Enums"]["research_confidence"]
            | null
          trigger_run_id?: string | null
          updated_at?: string
          use_case: string
        }
        Update: {
          classification?:
            | Database["public"]["Enums"]["lead_classification"]
            | null
          company_name?: string
          company_website?: string | null
          created_at?: string
          email?: string
          enriched_at?: string | null
          enrichment?: Json | null
          enrichment_attempt?: number
          enrichment_error?: string | null
          enrichment_status?: Database["public"]["Enums"]["enrichment_status"]
          enrichment_version?: number
          fit_score?: number | null
          full_name?: string
          id?: string
          job_title?: string | null
          research_confidence?:
            | Database["public"]["Enums"]["research_confidence"]
            | null
          trigger_run_id?: string | null
          updated_at?: string
          use_case?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      claim_enrichment: {
        Args: {
          p_attempt: number
          p_run_id: string
          p_run_url?: string
          p_signup_id: string
          p_version: number
        }
        Returns: Json
      }
      claim_sales_notification: {
        Args: {
          p_channel: string
          p_run_id: string
          p_signup_id: string
          p_version: number
        }
        Returns: Json
      }
      complete_enrichment: {
        Args: {
          p_attempt: number
          p_classification: Database["public"]["Enums"]["lead_classification"]
          p_enrichment: Json
          p_error?: string
          p_fit_score: number
          p_job_title: string
          p_notify: boolean
          p_qualification: Json
          p_research_confidence: Database["public"]["Enums"]["research_confidence"]
          p_run_id: string
          p_signup_id: string
          p_status: Database["public"]["Enums"]["enrichment_status"]
          p_usage: Json
          p_version: number
        }
        Returns: Json
      }
      decide_lead_review: {
        Args: {
          p_attempt: number
          p_decision: Database["public"]["Enums"]["review_status"]
          p_signup_id: string
          p_user_id: string
          p_version: number
        }
        Returns: Json
      }
      fail_enrichment: {
        Args: {
          p_attempt: number
          p_error: string
          p_run_id: string
          p_signup_id: string
          p_version: number
        }
        Returns: Json
      }
      get_lead_stats: {
        Args: Record<PropertyKey, never>
        Returns: {
          average_score: number
          hot: number
          in_progress: number
          total: number
        }[]
      }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      open_lead_review: {
        Args: {
          p_attempt: number
          p_expires_at: string
          p_run_id: string
          p_signup_id: string
          p_version: number
          p_wait_token_id: string
        }
        Returns: Json
      }
      request_enrichment_retry: {
        Args: {
          p_expected_attempt: number
          p_expected_version: number
          p_fresh: boolean
          p_signup_id: string
          p_takeover: boolean
        }
        Returns: Json
      }
    }
    Enums: {
      enrichment_stage:
        | "claimed"
        | "researching"
        | "qualifying"
        | "completed"
        | "failed"
        | "abandoned"
      enrichment_status:
        | "pending"
        | "processing"
        | "completed"
        | "partial"
        | "failed"
      lead_classification: "hot" | "warm" | "cold" | "needs_review"
      notification_status: "pending" | "sending" | "sent" | "failed" | "skipped"
      research_confidence: "high" | "medium" | "low"
      research_status: "pending" | "completed" | "failed" | "reused"
      review_status: "pending" | "approved" | "rejected" | "expired"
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      enrichment_stage: [
        "claimed",
        "researching",
        "qualifying",
        "completed",
        "failed",
        "abandoned",
      ],
      enrichment_status: [
        "pending",
        "processing",
        "completed",
        "partial",
        "failed",
      ],
      lead_classification: ["hot", "warm", "cold", "needs_review"],
      notification_status: ["pending", "sending", "sent", "failed", "skipped"],
      research_confidence: ["high", "medium", "low"],
      research_status: ["pending", "completed", "failed", "reused"],
      review_status: ["pending", "approved", "rejected", "expired"],
    },
  },
} as const
