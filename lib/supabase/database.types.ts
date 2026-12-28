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
      admin_audit_events: {
        Row: {
          action: string
          created_at: string
          id: string
          ip_address: string | null
          metadata: Json
          resource_id: string | null
          resource_type: string | null
          user_agent: string | null
        }
        Insert: {
          action: string
          created_at?: string
          id?: string
          ip_address?: string | null
          metadata?: Json
          resource_id?: string | null
          resource_type?: string | null
          user_agent?: string | null
        }
        Update: {
          action?: string
          created_at?: string
          id?: string
          ip_address?: string | null
          metadata?: Json
          resource_id?: string | null
          resource_type?: string | null
          user_agent?: string | null
        }
        Relationships: []
      }
      admin_login_attempts: {
        Row: {
          created_at: string
          id: string
          identifier: string
          success: boolean
        }
        Insert: {
          created_at?: string
          id?: string
          identifier: string
          success?: boolean
        }
        Update: {
          created_at?: string
          id?: string
          identifier?: string
          success?: boolean
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          key: string
          updated_at: string
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          value: Json
        }
        Update: {
          key?: string
          updated_at?: string
          value?: Json
        }
        Relationships: []
      }
      gmail_ingested_messages: {
        Row: {
          created_at: string
          error: string | null
          gmail_message_id: string
          id: string
          paper_urls: string[]
          received_at: string | null
          sender: string | null
          status: string
          subject: string | null
          thread_id: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          error?: string | null
          gmail_message_id: string
          id?: string
          paper_urls?: string[]
          received_at?: string | null
          sender?: string | null
          status?: string
          subject?: string | null
          thread_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          error?: string | null
          gmail_message_id?: string
          id?: string
          paper_urls?: string[]
          received_at?: string | null
          sender?: string | null
          status?: string
          subject?: string | null
          thread_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      paper_analyses: {
        Row: {
          brief: Json
          created_at: string
          id: string
          model: string
          paper_id: string
          prompt_version: string
          updated_at: string
        }
        Insert: {
          brief: Json
          created_at?: string
          id?: string
          model: string
          paper_id: string
          prompt_version: string
          updated_at?: string
        }
        Update: {
          brief?: Json
          created_at?: string
          id?: string
          model?: string
          paper_id?: string
          prompt_version?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "paper_analyses_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_analyses_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers_public"
            referencedColumns: ["id"]
          },
        ]
      }
      paper_generation_runs: {
        Row: {
          arxiv_id: string
          cache_creation_input_tokens: number | null
          cache_read_input_tokens: number | null
          created_at: string
          error: string | null
          id: string
          input_tokens: number | null
          latency_ms: number | null
          model: string
          output: Json | null
          output_tokens: number | null
          paper_id: string
          prompt_text: string
          prompt_version: string
          status: string
          step: string | null
          stop_reason: string | null
        }
        Insert: {
          arxiv_id: string
          cache_creation_input_tokens?: number | null
          cache_read_input_tokens?: number | null
          created_at?: string
          error?: string | null
          id?: string
          input_tokens?: number | null
          latency_ms?: number | null
          model: string
          output?: Json | null
          output_tokens?: number | null
          paper_id: string
          prompt_text: string
          prompt_version: string
          status: string
          step?: string | null
          stop_reason?: string | null
        }
        Update: {
          arxiv_id?: string
          cache_creation_input_tokens?: number | null
          cache_read_input_tokens?: number | null
          created_at?: string
          error?: string | null
          id?: string
          input_tokens?: number | null
          latency_ms?: number | null
          model?: string
          output?: Json | null
          output_tokens?: number | null
          paper_id?: string
          prompt_text?: string
          prompt_version?: string
          status?: string
          step?: string | null
          stop_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "paper_generation_runs_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_generation_runs_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers_public"
            referencedColumns: ["id"]
          },
        ]
      }
      paper_processing_jobs: {
        Row: {
          arxiv_id: string
          attempts: number
          claim_token: string | null
          completed_at: string | null
          completed_steps: string[]
          created_at: string
          id: string
          kind: string
          last_error: string | null
          locked_at: string | null
          max_attempts: number
          model: string | null
          paper_id: string
          run_after: string
          status: string
          updated_at: string
        }
        Insert: {
          arxiv_id: string
          attempts?: number
          claim_token?: string | null
          completed_at?: string | null
          completed_steps?: string[]
          created_at?: string
          id?: string
          kind?: string
          last_error?: string | null
          locked_at?: string | null
          max_attempts?: number
          model?: string | null
          paper_id: string
          run_after?: string
          status?: string
          updated_at?: string
        }
        Update: {
          arxiv_id?: string
          attempts?: number
          claim_token?: string | null
          completed_at?: string | null
          completed_steps?: string[]
          created_at?: string
          id?: string
          kind?: string
          last_error?: string | null
          locked_at?: string | null
          max_attempts?: number
          model?: string | null
          paper_id?: string
          run_after?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "paper_processing_jobs_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_processing_jobs_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers_public"
            referencedColumns: ["id"]
          },
        ]
      }
      papers: {
        Row: {
          abstract: string | null
          arxiv_id: string
          authors: string[] | null
          brief: Json | null
          brief_prompt_version: string | null
          created_at: string
          id: string
          processing_error: string | null
          processing_model: string | null
          processing_status: string
          rating: string | null
          read_at: string | null
          relevance: Json | null
          relevance_label: string | null
          relevance_profile_version: number | null
          relevance_score: number | null
          report_email_error: string | null
          report_email_sent_at: string | null
          snoozed_until: string | null
          source: string | null
          source_message_id: string | null
          source_paper_id: string | null
          summary_contributions: string | null
          summary_contributions_caveman: string | null
          summary_contributions_easy: string | null
          summary_overview: string | null
          summary_overview_caveman: string | null
          summary_overview_easy: string | null
          summary_prior_work_delta: string | null
          summary_prior_work_delta_caveman: string | null
          summary_prior_work_delta_easy: string | null
          summary_project_ideas: string[] | null
          tags: string[]
          telegram_message_id: number | null
          telegram_sent_at: string | null
          title: string | null
          updated_at: string
          url: string
          verdict: string | null
          verdict_at: string | null
          verdict_source: string | null
        }
        Insert: {
          abstract?: string | null
          arxiv_id: string
          authors?: string[] | null
          brief?: Json | null
          brief_prompt_version?: string | null
          created_at?: string
          id?: string
          processing_error?: string | null
          processing_model?: string | null
          processing_status?: string
          rating?: string | null
          read_at?: string | null
          relevance?: Json | null
          relevance_label?: string | null
          relevance_profile_version?: number | null
          relevance_score?: number | null
          report_email_error?: string | null
          report_email_sent_at?: string | null
          snoozed_until?: string | null
          source?: string | null
          source_message_id?: string | null
          source_paper_id?: string | null
          summary_contributions?: string | null
          summary_contributions_caveman?: string | null
          summary_contributions_easy?: string | null
          summary_overview?: string | null
          summary_overview_caveman?: string | null
          summary_overview_easy?: string | null
          summary_prior_work_delta?: string | null
          summary_prior_work_delta_caveman?: string | null
          summary_prior_work_delta_easy?: string | null
          summary_project_ideas?: string[] | null
          tags?: string[]
          telegram_message_id?: number | null
          telegram_sent_at?: string | null
          title?: string | null
          updated_at?: string
          url: string
          verdict?: string | null
          verdict_at?: string | null
          verdict_source?: string | null
        }
        Update: {
          abstract?: string | null
          arxiv_id?: string
          authors?: string[] | null
          brief?: Json | null
          brief_prompt_version?: string | null
          created_at?: string
          id?: string
          processing_error?: string | null
          processing_model?: string | null
          processing_status?: string
          rating?: string | null
          read_at?: string | null
          relevance?: Json | null
          relevance_label?: string | null
          relevance_profile_version?: number | null
          relevance_score?: number | null
          report_email_error?: string | null
          report_email_sent_at?: string | null
          snoozed_until?: string | null
          source?: string | null
          source_message_id?: string | null
          source_paper_id?: string | null
          summary_contributions?: string | null
          summary_contributions_caveman?: string | null
          summary_contributions_easy?: string | null
          summary_overview?: string | null
          summary_overview_caveman?: string | null
          summary_overview_easy?: string | null
          summary_prior_work_delta?: string | null
          summary_prior_work_delta_caveman?: string | null
          summary_prior_work_delta_easy?: string | null
          summary_project_ideas?: string[] | null
          tags?: string[]
          telegram_message_id?: number | null
          telegram_sent_at?: string | null
          title?: string | null
          updated_at?: string
          url?: string
          verdict?: string | null
          verdict_at?: string | null
          verdict_source?: string | null
        }
        Relationships: []
      }
      saved_project_ideas: {
        Row: {
          created_at: string
          id: string
          idea_text: string
          notes: string | null
          paper_id: string
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          idea_text: string
          notes?: string | null
          paper_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          idea_text?: string
          notes?: string | null
          paper_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_project_ideas_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_project_ideas_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers_public"
            referencedColumns: ["id"]
          },
        ]
      }
      scholar_inbox_sync: {
        Row: {
          arxiv_id: string | null
          attempts: number
          first_attempt_at: string | null
          last_error: string | null
          paper_id: string
          scholar_paper_id: string | null
          send_after: string | null
          sent_at: string | null
          sent_rating: number | null
          source_paper_id: string | null
          status: string
          title: string | null
          tossed_at: string | null
          updated_at: string
          wanted_at: string
          wanted_rating: number
        }
        Insert: {
          arxiv_id?: string | null
          attempts?: number
          first_attempt_at?: string | null
          last_error?: string | null
          paper_id: string
          scholar_paper_id?: string | null
          send_after?: string | null
          sent_at?: string | null
          sent_rating?: number | null
          source_paper_id?: string | null
          status?: string
          title?: string | null
          tossed_at?: string | null
          updated_at?: string
          wanted_at?: string
          wanted_rating: number
        }
        Update: {
          arxiv_id?: string | null
          attempts?: number
          first_attempt_at?: string | null
          last_error?: string | null
          paper_id?: string
          scholar_paper_id?: string | null
          send_after?: string | null
          sent_at?: string | null
          sent_rating?: number | null
          source_paper_id?: string | null
          status?: string
          title?: string | null
          tossed_at?: string | null
          updated_at?: string
          wanted_at?: string
          wanted_rating?: number
        }
        Relationships: []
      }
      telegram_updates: {
        Row: {
          received_at: string
          update_id: number
        }
        Insert: {
          received_at?: string
          update_id: number
        }
        Update: {
          received_at?: string
          update_id?: number
        }
        Relationships: []
      }
    }
    Views: {
      papers_public: {
        Row: {
          abstract: string | null
          arxiv_id: string | null
          authors: string[] | null
          brief: Json | null
          created_at: string | null
          id: string | null
          processing_model: string | null
          processing_status: string | null
          summary_contributions: string | null
          summary_contributions_caveman: string | null
          summary_contributions_easy: string | null
          summary_overview: string | null
          summary_overview_caveman: string | null
          summary_overview_easy: string | null
          summary_prior_work_delta: string | null
          summary_prior_work_delta_caveman: string | null
          summary_prior_work_delta_easy: string | null
          summary_project_ideas: string[] | null
          tags: string[] | null
          title: string | null
          url: string | null
        }
        Insert: {
          abstract?: string | null
          arxiv_id?: string | null
          authors?: string[] | null
          brief?: Json | null
          created_at?: string | null
          id?: string | null
          processing_model?: string | null
          processing_status?: string | null
          summary_contributions?: string | null
          summary_contributions_caveman?: string | null
          summary_contributions_easy?: string | null
          summary_overview?: string | null
          summary_overview_caveman?: string | null
          summary_overview_easy?: string | null
          summary_prior_work_delta?: string | null
          summary_prior_work_delta_caveman?: string | null
          summary_prior_work_delta_easy?: string | null
          summary_project_ideas?: string[] | null
          tags?: string[] | null
          title?: string | null
          url?: string | null
        }
        Update: {
          abstract?: string | null
          arxiv_id?: string | null
          authors?: string[] | null
          brief?: Json | null
          created_at?: string | null
          id?: string | null
          processing_model?: string | null
          processing_status?: string | null
          summary_contributions?: string | null
          summary_contributions_caveman?: string | null
          summary_contributions_easy?: string | null
          summary_overview?: string | null
          summary_overview_caveman?: string | null
          summary_overview_easy?: string | null
          summary_prior_work_delta?: string | null
          summary_prior_work_delta_caveman?: string | null
          summary_prior_work_delta_easy?: string | null
          summary_project_ideas?: string[] | null
          tags?: string[] | null
          title?: string | null
          url?: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      claim_next_paper_processing_job: {
        Args: { p_stale_before: string }
        Returns: {
          arxiv_id: string
          attempts: number
          claim_token: string
          job_id: string
          locked_at: string
          max_attempts: number
          paper_id: string
        }[]
      }
      claim_scholar_inbox_ratings: {
        Args: { p_lease?: string; p_limit?: number }
        Returns: {
          arxiv_id: string | null
          attempts: number
          first_attempt_at: string | null
          last_error: string | null
          paper_id: string
          scholar_paper_id: string | null
          send_after: string | null
          sent_at: string | null
          sent_rating: number | null
          source_paper_id: string | null
          status: string
          title: string | null
          tossed_at: string | null
          updated_at: string
          wanted_at: string
          wanted_rating: number
        }[]
        SetofOptions: {
          from: "*"
          to: "scholar_inbox_sync"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      kick_paper_worker: { Args: never; Returns: number }
      paper_worker_has_due_work: {
        Args: { p_stale_before?: string }
        Returns: boolean
      }
      queue_unsent_scholar_inbox_ratings: { Args: never; Returns: number }
      record_scholar_inbox_rating_sent: {
        Args: {
          p_paper_id: string
          p_rating: number
          p_scholar_paper_id?: string
        }
        Returns: {
          arxiv_id: string | null
          attempts: number
          first_attempt_at: string | null
          last_error: string | null
          paper_id: string
          scholar_paper_id: string | null
          send_after: string | null
          sent_at: string | null
          sent_rating: number | null
          source_paper_id: string | null
          status: string
          title: string | null
          tossed_at: string | null
          updated_at: string
          wanted_at: string
          wanted_rating: number
        }[]
        SetofOptions: {
          from: "*"
          to: "scholar_inbox_sync"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      scholar_inbox_sync_is_paused: { Args: never; Returns: boolean }
      store_paper_analysis: {
        Args: {
          p_brief: Json
          p_model: string
          p_paper_id: string
          p_prefer_primary: boolean
          p_prompt_version: string
          p_tags: string[]
        }
        Returns: boolean
      }
      toss_paper: { Args: { p_paper_id: string }; Returns: boolean }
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
