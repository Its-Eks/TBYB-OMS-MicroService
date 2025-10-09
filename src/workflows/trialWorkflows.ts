export type TrialWorkflowState = 'trial_created' | 'trial_active' | 'trial_expiring' | 'trial_converted' | 'trial_cancelled' | 'trial_expired';

export interface TrialWorkflowTransition {
  from: TrialWorkflowState;
  to: TrialWorkflowState;
  name: string;
}

export const trialWorkflowDefinition: {
  states: TrialWorkflowState[];
  transitions: TrialWorkflowTransition[];
} = {
  states: ['trial_created', 'trial_active', 'trial_expiring', 'trial_converted', 'trial_cancelled', 'trial_expired'],
  transitions: [
    { from: 'trial_created', to: 'trial_active', name: 'activate' },
    { from: 'trial_active', to: 'trial_expiring', name: 'approach_end' },
    { from: 'trial_active', to: 'trial_converted', name: 'convert' },
    { from: 'trial_active', to: 'trial_cancelled', name: 'cancel' },
    { from: 'trial_expiring', to: 'trial_converted', name: 'convert' },
    { from: 'trial_expiring', to: 'trial_expired', name: 'expire' },
  ]
};

export function getNextStates(current: TrialWorkflowState): TrialWorkflowState[] {
  return trialWorkflowDefinition.transitions
    .filter(t => t.from === current)
    .map(t => t.to);
}


// Utility: suggest a deterministic next state for demo/testing
export function suggestNextState(current: TrialWorkflowState): TrialWorkflowState | null {
  const next = getNextStates(current);
  return next.length > 0 ? next[0] : null;
}


