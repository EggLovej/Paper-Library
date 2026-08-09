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
      paper_generation_runs: {
        Row: {
          acceptance_status: string
          arxiv_id: string
          claim_token: string | null
          created_at: string
          error: string | null
          id: string
          job_id: string | null
          latency_ms: number | null
          model: string
          output: Json | null
          paper_id: string
          prompt_text: string
          prompt_version: string
          status: string
        }
        Insert: {
          acceptance_status?: string
          arxiv_id: string
          claim_token?: string | null
          created_at?: string
          error?: string | null
          id?: string
          job_id?: string | null
          latency_ms?: number | null
          model: string
          output?: Json | null
          paper_id: string
          prompt_text: string
          prompt_version: string
          status: string
        }
        Update: {
          acceptance_status?: string
          arxiv_id?: string
          claim_token?: string | null
          created_at?: string
          error?: string | null
          id?: string
          job_id?: string | null
          latency_ms?: number | null
          model?: string
          output?: Json | null
          paper_id?: string
          prompt_text?: string
          prompt_version?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "paper_generation_runs_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "paper_library_entries"
            referencedColumns: ["latest_job_id"]
          },
          {
            foreignKeyName: "paper_generation_runs_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "paper_processing_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_generation_runs_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "paper_library_entries"
            referencedColumns: ["id"]
          },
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
            referencedRelation: "saved_project_library_entries"
            referencedColumns: ["paper_record_id"]
          },
        ]
      }
      paper_processing_jobs: {
        Row: {
          arxiv_id: string
          attempts: number
          claim_token: string | null
          completed_at: string | null
          created_at: string
          id: string
          last_error: string | null
          locked_at: string | null
          max_attempts: number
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
          created_at?: string
          id?: string
          last_error?: string | null
          locked_at?: string | null
          max_attempts?: number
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
          created_at?: string
          id?: string
          last_error?: string | null
          locked_at?: string | null
          max_attempts?: number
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
            referencedRelation: "paper_library_entries"
            referencedColumns: ["id"]
          },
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
            referencedRelation: "saved_project_library_entries"
            referencedColumns: ["paper_record_id"]
          },
        ]
      }
      paper_rating_actions: {
        Row: {
          consumed_at: string
          created_at: string
          expires_at: string
          nonce: string
          paper_id: string
          rating: string
        }
        Insert: {
          consumed_at?: string
          created_at?: string
          expires_at: string
          nonce: string
          paper_id: string
          rating: string
        }
        Update: {
          consumed_at?: string
          created_at?: string
          expires_at?: string
          nonce?: string
          paper_id?: string
          rating?: string
        }
        Relationships: [
          {
            foreignKeyName: "paper_rating_actions_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "paper_library_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_rating_actions_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_rating_actions_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "saved_project_library_entries"
            referencedColumns: ["paper_record_id"]
          },
        ]
      }
      paper_report_deliveries: {
        Row: {
          claim_token: string
          created_at: string
          error: string | null
          finalized_at: string | null
          generation_run_id: string
          id: string
          idempotency_key: string
          job_id: string
          paper_id: string
          provider_email_id: string | null
          status: string
          updated_at: string
        }
        Insert: {
          claim_token: string
          created_at?: string
          error?: string | null
          finalized_at?: string | null
          generation_run_id: string
          id?: string
          idempotency_key: string
          job_id: string
          paper_id: string
          provider_email_id?: string | null
          status: string
          updated_at?: string
        }
        Update: {
          claim_token?: string
          created_at?: string
          error?: string | null
          finalized_at?: string | null
          generation_run_id?: string
          id?: string
          idempotency_key?: string
          job_id?: string
          paper_id?: string
          provider_email_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "paper_report_deliveries_generation_run_id_fkey"
            columns: ["generation_run_id"]
            isOneToOne: false
            referencedRelation: "paper_generation_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_report_deliveries_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: true
            referencedRelation: "paper_library_entries"
            referencedColumns: ["latest_job_id"]
          },
          {
            foreignKeyName: "paper_report_deliveries_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: true
            referencedRelation: "paper_processing_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_report_deliveries_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "paper_library_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_report_deliveries_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "papers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "paper_report_deliveries_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "saved_project_library_entries"
            referencedColumns: ["paper_record_id"]
          },
        ]
      }
      papers: {
        Row: {
          abstract: string | null
          arxiv_id: string
          authors: string[] | null
          created_at: string
          id: string
          processing_error: string | null
          processing_model: string | null
          processing_status: string
          rating: string | null
          report_email_error: string | null
          report_email_sent_at: string | null
          search_text: string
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
          title: string | null
          updated_at: string
          url: string
        }
        Insert: {
          abstract?: string | null
          arxiv_id: string
          authors?: string[] | null
          created_at?: string
          id?: string
          processing_error?: string | null
          processing_model?: string | null
          processing_status?: string
          rating?: string | null
          report_email_error?: string | null
          report_email_sent_at?: string | null
          search_text?: string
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
          title?: string | null
          updated_at?: string
          url: string
        }
        Update: {
          abstract?: string | null
          arxiv_id?: string
          authors?: string[] | null
          created_at?: string
          id?: string
          processing_error?: string | null
          processing_model?: string | null
          processing_status?: string
          rating?: string | null
          report_email_error?: string | null
          report_email_sent_at?: string | null
          search_text?: string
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
          title?: string | null
          updated_at?: string
          url?: string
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
            referencedRelation: "paper_library_entries"
            referencedColumns: ["id"]
          },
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
            referencedRelation: "saved_project_library_entries"
            referencedColumns: ["paper_record_id"]
          },
        ]
      }
    }
    Views: {
      paper_library_entries: {
        Row: {
          abstract: string | null
          arxiv_id: string | null
          authors: string[] | null
          created_at: string | null
          id: string | null
          latest_job_attempts: number | null
          latest_job_completed_at: string | null
          latest_job_created_at: string | null
          latest_job_id: string | null
          latest_job_last_error: string | null
          latest_job_locked_at: string | null
          latest_job_max_attempts: number | null
          latest_job_run_after: string | null
          latest_job_status: string | null
          latest_job_updated_at: string | null
          processing_error: string | null
          processing_model: string | null
          processing_status: string | null
          rating: string | null
          report_email_error: string | null
          report_email_sent_at: string | null
          search_text: string | null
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
          title: string | null
          updated_at: string | null
          url: string | null
        }
        Relationships: []
      }
      saved_project_library_entries: {
        Row: {
          created_at: string | null
          id: string | null
          idea_text: string | null
          notes: string | null
          paper_arxiv_id: string | null
          paper_authors: string[] | null
          paper_created_at: string | null
          paper_id: string | null
          paper_processing_status: string | null
          paper_rating: string | null
          paper_record_id: string | null
          paper_title: string | null
          paper_url: string | null
          search_text: string | null
          status: string | null
          updated_at: string | null
        }
        Relationships: [
          {
            foreignKeyName: "saved_project_ideas_paper_id_fkey"
            columns: ["paper_id"]
            isOneToOne: false
            referencedRelation: "paper_library_entries"
            referencedColumns: ["id"]
          },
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
            referencedRelation: "saved_project_library_entries"
            referencedColumns: ["paper_record_id"]
          },
        ]
      }
    }
    Functions: {
      accept_paper_generation_run: {
        Args: {
          p_abstract?: string
          p_authors: string[]
          p_claim_token: string
          p_generation_run_id: string
          p_job_id: string
          p_processing_model: string
          p_summary_contributions: string
          p_summary_contributions_caveman: string
          p_summary_contributions_easy: string
          p_summary_overview: string
          p_summary_overview_caveman: string
          p_summary_overview_easy: string
          p_summary_prior_work_delta: string
          p_summary_prior_work_delta_caveman: string
          p_summary_prior_work_delta_easy: string
          p_summary_project_ideas: string[]
          p_title?: string
        }
        Returns: boolean
      }
      begin_paper_processing_attempt: {
        Args: { p_claim_token: string; p_job_id: string }
        Returns: {
          accepted_generation_run_id: string
          accepted_model: string
          accepted_output: Json
          lease_active: boolean
        }[]
      }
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
      complete_paper_processing_attempt: {
        Args: { p_claim_token: string; p_job_id: string }
        Returns: boolean
      }
      consume_paper_rating_action: {
        Args: {
          p_expires_at: string
          p_nonce: string
          p_paper_id: string
          p_rating: string
        }
        Returns: {
          outcome: string
          paper_id: string
          rating: string
        }[]
      }
      fail_paper_processing_attempt: {
        Args: {
          p_claim_token: string
          p_error: string
          p_job_id: string
          p_next_run_after?: string
          p_terminal: boolean
        }
        Returns: boolean
      }
      finalize_paper_report_delivery: {
        Args: {
          p_claim_token: string
          p_error?: string
          p_job_id: string
          p_provider_email_id?: string
          p_status: string
        }
        Returns: boolean
      }
      list_papers_page: {
        Args: {
          p_author?: string
          p_before_created_at?: string
          p_before_id?: string
          p_model?: string
          p_page_size?: number
          p_rating?: string
          p_search?: string
          p_view?: string
        }
        Returns: {
          abstract: string | null
          arxiv_id: string | null
          authors: string[] | null
          created_at: string | null
          id: string | null
          latest_job_attempts: number | null
          latest_job_completed_at: string | null
          latest_job_created_at: string | null
          latest_job_id: string | null
          latest_job_last_error: string | null
          latest_job_locked_at: string | null
          latest_job_max_attempts: number | null
          latest_job_run_after: string | null
          latest_job_status: string | null
          latest_job_updated_at: string | null
          processing_error: string | null
          processing_model: string | null
          processing_status: string | null
          rating: string | null
          report_email_error: string | null
          report_email_sent_at: string | null
          search_text: string | null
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
          title: string | null
          updated_at: string | null
          url: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "paper_library_entries"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      list_saved_projects_page: {
        Args: {
          p_before_created_at?: string
          p_before_id?: string
          p_page_size?: number
          p_search?: string
        }
        Returns: {
          created_at: string | null
          id: string | null
          idea_text: string | null
          notes: string | null
          paper_arxiv_id: string | null
          paper_authors: string[] | null
          paper_created_at: string | null
          paper_id: string | null
          paper_processing_status: string | null
          paper_rating: string | null
          paper_record_id: string | null
          paper_title: string | null
          paper_url: string | null
          search_text: string | null
          status: string | null
          updated_at: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "saved_project_library_entries"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      prepare_paper_report_delivery: {
        Args: {
          p_claim_token: string
          p_generation_run_id: string
          p_job_id: string
        }
        Returns: {
          action: string
          idempotency_key: string
        }[]
      }
      queue_paper_processing: {
        Args: { p_mode: string; p_paper_id: string }
        Returns: {
          error_message: string
          job_id: string
          job_status: string
          outcome: string
        }[]
      }
      reconcile_paper_report_delivery: {
        Args: {
          p_error?: string
          p_job_id: string
          p_provider_email_id?: string
          p_status: string
        }
        Returns: boolean
      }
      submit_paper_and_enqueue: {
        Args: {
          p_arxiv_id: string
          p_source?: string
          p_source_message_id?: string
          p_source_paper_id?: string
          p_url: string
        }
        Returns: {
          arxiv_id: string
          created: boolean
          job_id: string
          job_status: string
          paper_id: string
          processing_status: string
          queued: boolean
        }[]
      }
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
