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
export type FreshnessVerdict = "fresh" | "stale" | "restamped" | "ghost";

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
