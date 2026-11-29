import colors from '@/constants/colors';

/**
 * Keep the app interface aligned with the light web planner.
 * The map can opt into its own dark appearance independently.
 */
export function useColors() {
  return { ...colors.light, radius: colors.radius };
}
