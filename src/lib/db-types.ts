export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type ApplyScope = "specific" | "worldwide";
export type WorkplaceType = "remote" | "hybrid" | "onsite";
export type JobPostingStatus = "active" | "closed";
export type JobApplyMethod = "ats" | "email";
export type WatchlistAdapterType =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "workday"
  | "smartrecruiters"
  | "workable";
export type WatchlistDiscoverySource =
  | "seed"
  | "common_crawl"
  | "open_jobs"
  | "github_directory"
  | "search_api"
  | "manual";
export type FreshnessVerdict = "fresh" | "stale" | "restamped" | "ghost";
export type CareerMemoryKind = "experience_story" | "reusable_answer";
export type CareerMemoryProvenance = "career_interview" | "manual" | "autofill_learned";
export type CareerMemoryStatus = "draft" | "verified";
export type CareerInterviewSessionStatus = "active" | "paused" | "completed";
export type PendingTailoredCvProvider = "gemini" | "chatgpt" | "claude";

export interface Database {
  public: {
    Tables: {
      users: {
        Row: {
          id: string;
          email: string;
          byok_credentials_encrypted: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          byok_credentials_encrypted?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          byok_credentials_encrypted?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          user_id: string;
          full_name: string | null;
          headline: string | null;
          linkedin: string | null;
          city: string | null;
          region: string | null;
          country: string | null;
          primary_citizenship: string | null;
          secondary_citizenship: string | null;
          apply_scope: ApplyScope;
          apply_countries: string[];
          hide_restricted_citizenship_jobs: boolean;
          employment_types: string[];
          phone_encrypted: Json | null;
          address_encrypted: Json | null;
          synced_resume_id: string | null;
          synced_career_json: Json | null;
          languages_json: Json;
          screening_defaults_json?: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          full_name?: string | null;
          headline?: string | null;
          linkedin?: string | null;
          city?: string | null;
          region?: string | null;
          country?: string | null;
          primary_citizenship?: string | null;
          secondary_citizenship?: string | null;
          apply_scope?: ApplyScope;
          apply_countries?: string[];
          hide_restricted_citizenship_jobs?: boolean;
          employment_types?: string[];
          phone_encrypted?: Json | null;
          address_encrypted?: Json | null;
          synced_resume_id?: string | null;
          synced_career_json?: Json | null;
          languages_json?: Json;
          screening_defaults_json?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          full_name?: string | null;
          headline?: string | null;
          linkedin?: string | null;
          city?: string | null;
          region?: string | null;
          country?: string | null;
          primary_citizenship?: string | null;
          secondary_citizenship?: string | null;
          apply_scope?: ApplyScope;
          apply_countries?: string[];
          hide_restricted_citizenship_jobs?: boolean;
          employment_types?: string[];
          phone_encrypted?: Json | null;
          address_encrypted?: Json | null;
          synced_resume_id?: string | null;
          synced_career_json?: Json | null;
          languages_json?: Json;
          screening_defaults_json?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      eeo_responses: {
        Row: {
          id: string;
          user_id: string;
          gender_encrypted: Json | null;
          race_ethnicity_encrypted: Json | null;
          veteran_status_encrypted: Json | null;
          disability_status_encrypted: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          gender_encrypted?: Json | null;
          race_ethnicity_encrypted?: Json | null;
          veteran_status_encrypted?: Json | null;
          disability_status_encrypted?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          gender_encrypted?: Json | null;
          race_ethnicity_encrypted?: Json | null;
          veteran_status_encrypted?: Json | null;
          disability_status_encrypted?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "eeo_responses_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      resume_profiles: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          target_role: string;
          content: string;
          structured_content: Json | null;
          parsed_skills: string[];
          is_active: boolean;
          is_master: boolean;
          original_file_path: string | null;
          original_file_mime?: string | null;
          original_file_name?: string | null;
          original_docx_path?: string | null;
          style_profile: Json | null;
          has_user_edits: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          target_role?: string;
          content: string;
          structured_content?: Json | null;
          parsed_skills?: string[];
          is_active?: boolean;
          is_master?: boolean;
          original_file_path?: string | null;
          original_file_mime?: string | null;
          original_file_name?: string | null;
          original_docx_path?: string | null;
          style_profile?: Json | null;
          has_user_edits?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          target_role?: string;
          content?: string;
          structured_content?: Json | null;
          parsed_skills?: string[];
          is_active?: boolean;
          is_master?: boolean;
          original_file_path?: string | null;
          original_file_mime?: string | null;
          original_file_name?: string | null;
          original_docx_path?: string | null;
          style_profile?: Json | null;
          has_user_edits?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "resume_profiles_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      onboarding_drafts: {
        Row: {
          id: string;
          user_id: string;
          draft_json: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          draft_json?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          draft_json?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "onboarding_drafts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      job_postings: {
        Row: {
          id: string;
          source: string;
          source_url: string;
          title: string;
          company: string;
          location: string;
          country_code: string;
          sector: string;
          hub: string | null;
          workplace_type: WorkplaceType;
          employment_type: string | null;
          requires_citizenship: string[];
          itar_restricted: boolean;
          required_skills: string[];
          experience_years: number | null;
          raw_text: string;
          status: JobPostingStatus;
          posted_at: string | null;
          first_seen_at: string;
          last_seen_at: string;
          freshness_verdict: FreshnessVerdict;
          apply_method?: JobApplyMethod | null;
          recruiter_email?: string | null;
          submitted_by_user_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          source: string;
          source_url: string;
          title: string;
          company: string;
          location: string;
          country_code?: string;
          sector?: string;
          hub?: string | null;
          workplace_type?: WorkplaceType;
          employment_type?: string | null;
          requires_citizenship?: string[];
          itar_restricted?: boolean;
          required_skills?: string[];
          experience_years?: number | null;
          raw_text: string;
          status?: JobPostingStatus;
          posted_at?: string | null;
          first_seen_at?: string;
          last_seen_at?: string;
          freshness_verdict?: FreshnessVerdict;
          apply_method?: JobApplyMethod | null;
          recruiter_email?: string | null;
          submitted_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          source?: string;
          source_url?: string;
          title?: string;
          company?: string;
          location?: string;
          country_code?: string;
          sector?: string;
          hub?: string | null;
          workplace_type?: WorkplaceType;
          employment_type?: string | null;
          requires_citizenship?: string[];
          itar_restricted?: boolean;
          required_skills?: string[];
          experience_years?: number | null;
          raw_text?: string;
          status?: JobPostingStatus;
          posted_at?: string | null;
          first_seen_at?: string;
          last_seen_at?: string;
          freshness_verdict?: FreshnessVerdict;
          apply_method?: JobApplyMethod | null;
          recruiter_email?: string | null;
          submitted_by_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "job_postings_submitted_by_user_id_fkey";
            columns: ["submitted_by_user_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      company_watchlist: {
        Row: {
          id: string;
          company: string;
          adapter: WatchlistAdapterType;
          slug: string;
          params: Json;
          domain: string | null;
          sector: string;
          country: string;
          discovery_source: WatchlistDiscoverySource;
          verified: boolean;
          active: boolean;
          last_polled_at: string | null;
          last_status: "ok" | "gone" | "error" | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          company: string;
          adapter: WatchlistAdapterType;
          slug: string;
          params?: Json;
          domain?: string | null;
          sector?: string;
          country?: string;
          discovery_source?: WatchlistDiscoverySource;
          verified?: boolean;
          active?: boolean;
          last_polled_at?: string | null;
          last_status?: "ok" | "gone" | "error" | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          company?: string;
          adapter?: WatchlistAdapterType;
          slug?: string;
          params?: Json;
          domain?: string | null;
          sector?: string;
          country?: string;
          discovery_source?: WatchlistDiscoverySource;
          verified?: boolean;
          active?: boolean;
          last_polled_at?: string | null;
          last_status?: "ok" | "gone" | "error" | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      career_memories: {
        Row: {
          id: string;
          user_id: string;
          kind: CareerMemoryKind;
          title: string | null;
          linked_company: string | null;
          linked_role: string | null;
          context: string | null;
          actions_and_decisions: string | null;
          question_prompt: string | null;
          answer: string | null;
          verified_metrics: Json;
          skills: string[];
          provenance: CareerMemoryProvenance;
          status: CareerMemoryStatus;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          kind: CareerMemoryKind;
          title?: string | null;
          linked_company?: string | null;
          linked_role?: string | null;
          context?: string | null;
          actions_and_decisions?: string | null;
          question_prompt?: string | null;
          answer?: string | null;
          verified_metrics?: Json;
          skills?: string[];
          provenance?: CareerMemoryProvenance;
          status?: CareerMemoryStatus;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          kind?: CareerMemoryKind;
          title?: string | null;
          linked_company?: string | null;
          linked_role?: string | null;
          context?: string | null;
          actions_and_decisions?: string | null;
          question_prompt?: string | null;
          answer?: string | null;
          verified_metrics?: Json;
          skills?: string[];
          provenance?: CareerMemoryProvenance;
          status?: CareerMemoryStatus;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "career_memories_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      career_interview_sessions: {
        Row: {
          id: string;
          user_id: string;
          job_posting_id: string | null;
          target_role_or_project: string | null;
          status: CareerInterviewSessionStatus;
          messages_json: Json;
          draft_memory_ids: string[];
          token_usage_json: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          job_posting_id?: string | null;
          target_role_or_project?: string | null;
          status?: CareerInterviewSessionStatus;
          messages_json?: Json;
          draft_memory_ids?: string[];
          token_usage_json?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          job_posting_id?: string | null;
          target_role_or_project?: string | null;
          status?: CareerInterviewSessionStatus;
          messages_json?: Json;
          draft_memory_ids?: string[];
          token_usage_json?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "career_interview_sessions_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "career_interview_sessions_job_posting_id_fkey";
            columns: ["job_posting_id"];
            isOneToOne: false;
            referencedRelation: "job_postings";
            referencedColumns: ["id"];
          },
        ];
      };
      extension_tokens: {
        Row: {
          id: string;
          user_id: string;
          label: string;
          token_hash: string;
          token_prefix: string;
          last_used_at: string | null;
          revoked_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          label?: string;
          token_hash: string;
          token_prefix: string;
          last_used_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          label?: string;
          token_hash?: string;
          token_prefix?: string;
          last_used_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "extension_tokens_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
        ];
      };
      user_job_states: {
        Row: {
          id: string;
          user_id: string;
          job_posting_id: string;
          is_liked: boolean;
          liked_at: string | null;
          is_applied: boolean;
          applied_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          job_posting_id: string;
          is_liked?: boolean;
          liked_at?: string | null;
          is_applied?: boolean;
          applied_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          job_posting_id?: string;
          is_liked?: boolean;
          liked_at?: string | null;
          is_applied?: boolean;
          applied_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_job_states_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "user_job_states_job_posting_id_fkey";
            columns: ["job_posting_id"];
            isOneToOne: false;
            referencedRelation: "job_postings";
            referencedColumns: ["id"];
          },
        ];
      };
      pending_tailored_cvs: {
        Row: {
          id: string;
          user_id: string;
          base_resume_profile_id: string | null;
          source_provider: PendingTailoredCvProvider | null;
          job_posting_id: string | null;
          job_title: string | null;
          job_company: string | null;
          suggested_name: string;
          target_role: string;
          tailored_resume_json: Json;
          tailored_markdown: string;
          new_career_memories_json: Json;
          assistant_reply: string | null;
          resume_changes_json: Json;
          warnings_json: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          base_resume_profile_id?: string | null;
          source_provider?: PendingTailoredCvProvider | null;
          job_posting_id?: string | null;
          job_title?: string | null;
          job_company?: string | null;
          suggested_name: string;
          target_role?: string;
          tailored_resume_json: Json;
          tailored_markdown: string;
          new_career_memories_json?: Json;
          assistant_reply?: string | null;
          resume_changes_json?: Json;
          warnings_json?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          base_resume_profile_id?: string | null;
          source_provider?: PendingTailoredCvProvider | null;
          job_posting_id?: string | null;
          job_title?: string | null;
          job_company?: string | null;
          suggested_name?: string;
          target_role?: string;
          tailored_resume_json?: Json;
          tailored_markdown?: string;
          new_career_memories_json?: Json;
          assistant_reply?: string | null;
          resume_changes_json?: Json;
          warnings_json?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pending_tailored_cvs_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "users";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pending_tailored_cvs_base_resume_profile_id_fkey";
            columns: ["base_resume_profile_id"];
            isOneToOne: false;
            referencedRelation: "resume_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pending_tailored_cvs_job_posting_id_fkey";
            columns: ["job_posting_id"];
            isOneToOne: false;
            referencedRelation: "job_postings";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

export type CanonicalTableName = keyof Database["public"]["Tables"];
export type TableRow<T extends CanonicalTableName> = Database["public"]["Tables"][T]["Row"];
export type TableInsert<T extends CanonicalTableName> = Database["public"]["Tables"][T]["Insert"];
export type TableUpdate<T extends CanonicalTableName> = Database["public"]["Tables"][T]["Update"];
