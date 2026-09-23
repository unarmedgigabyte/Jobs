import type { MultidimensionalScoreBreakdown } from "./types";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      users: {
        Row: {
          id: string;
          email: string;
          password_hash: string | null;
          full_name: string | null;
          tailoring_calls_used: number;
          tailoring_calls_reset_at: string;
          byok_credentials: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          email: string;
          password_hash?: string | null;
          full_name?: string | null;
          tailoring_calls_used?: number;
          tailoring_calls_reset_at?: string;
          byok_credentials?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          password_hash?: string | null;
          full_name?: string | null;
          tailoring_calls_used?: number;
          tailoring_calls_reset_at?: string;
          byok_credentials?: Json;
          created_at?: string;
          updated_at?: string;
        };
      };
      resume_profiles: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          target_role: string;
          content: string;
          parsed_skills: string[];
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
          parsed_skills?: string[];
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
          parsed_skills?: string[];
          is_master?: boolean;
          created_at?: string;
          updated_at?: string;
        };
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
      };
      job_postings: {
        Row: {
          id: string;
          title: string;
          company: string;
          location: string;
          country_code: string;
          sector: string;
          cluster: string | null;
          remote: boolean;
          employment_type: string | null;
          requires_citizenship: string[];
          required_skills: string[];
          itar_restricted: boolean;
          status: string;
          experience_years: number | null;
          multidimensional_score: MultidimensionalScoreBreakdown | null;
          source: string;
          source_url: string;
          posted_at: string;
          raw_text: string;
          created_at: string;
        };
        Insert: {
          id: string;
          title: string;
          company: string;
          location: string;
          country_code?: string;
          sector?: string;
          cluster?: string | null;
          remote?: boolean;
          employment_type?: string | null;
          requires_citizenship?: string[];
          required_skills?: string[];
          itar_restricted?: boolean;
          status?: string;
          experience_years?: number | null;
          multidimensional_score?: MultidimensionalScoreBreakdown | null;
          source: string;
          source_url: string;
          posted_at?: string;
          raw_text: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          title?: string;
          company?: string;
          location?: string;
          country_code?: string;
          sector?: string;
          cluster?: string | null;
          remote?: boolean;
          employment_type?: string | null;
          requires_citizenship?: string[];
          required_skills?: string[];
          itar_restricted?: boolean;
          status?: string;
          experience_years?: number | null;
          multidimensional_score?: MultidimensionalScoreBreakdown | null;
          source?: string;
          source_url?: string;
          posted_at?: string;
          raw_text?: string;
          created_at?: string;
        };
      };
    };
  };
}
