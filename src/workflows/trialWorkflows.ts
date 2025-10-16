// trialWorkflows.ts
export type TrialWorkflowState = 
  | 'trial_order_created'
  // Fiber-specific states only
  | 'trial_fno_provisioning'
  | 'trial_installation_pending'
  | 'trial_installation_scheduled'
  // Common states
  | 'trial_active'
  | 'trial_engaged'
  | 'trial_expiring'
  | 'trial_converted'
  | 'trial_expired'
  | 'trial_cancelled';

export interface TrialWorkflowTransition {
  from: TrialWorkflowState;
  to: TrialWorkflowState;
  name: string;
  action?: 'send_email' | 'update_state' | 'disable_service';
  emailTemplate?: string;
  triggerDay?: number; // Days since trial start
}

export const trialWorkflowDefinition: {
  states: TrialWorkflowState[];
  transitions: TrialWorkflowTransition[];
} = {
  states: [
    'trial_order_created',
    'trial_fno_provisioning',
    'trial_installation_pending',
    'trial_installation_scheduled',
    'trial_active',
    'trial_engaged',
    'trial_expiring',
    'trial_converted',
    'trial_expired',
    'trial_cancelled'
  ],
  transitions: [
    // Fiber workflow
    { 
      from: 'trial_order_created', 
      to: 'trial_fno_provisioning', 
      name: 'submit_fno_application',
      action: 'send_email',
      emailTemplate: 'fiber_trial_order_created'
    },
    { 
      from: 'trial_fno_provisioning', 
      to: 'trial_installation_pending', 
      name: 'fno_approved',
      action: 'send_email',
      emailTemplate: 'fiber_trial_fno_provisioning'
    },
    { 
      from: 'trial_installation_pending', 
      to: 'trial_installation_scheduled', 
      name: 'schedule_installation',
      action: 'send_email',
      emailTemplate: 'fiber_trial_installation_scheduled'
    },
    { 
      from: 'trial_installation_scheduled', 
      to: 'trial_active', 
      name: 'activate_service',
      action: 'send_email',
      emailTemplate: 'trial_activated'
    },
    
    // Wireless workflow
    { 
      from: 'trial_order_created', 
      to: 'trial_device_shipping', 
      name: 'ship_device',
      action: 'send_email',
      emailTemplate: 'wireless_trial_order_created'
    },
    { 
      from: 'trial_device_shipping', 
      to: 'trial_device_delivered', 
      name: 'device_delivered',
      action: 'send_email',
      emailTemplate: 'wireless_trial_device_shipping'
    },
    { 
      from: 'trial_device_delivered', 
      to: 'trial_self_install', 
      name: 'start_self_install',
      action: 'send_email',
      emailTemplate: 'wireless_trial_device_delivered'
    },
    { 
      from: 'trial_self_install', 
      to: 'trial_active', 
      name: 'complete_self_install',
      action: 'send_email',
      emailTemplate: 'trial_activated'
    },
    
    // Common trial progression (automated by cron)
    { 
      from: 'trial_active', 
      to: 'trial_engaged', 
      name: 'mark_engaged',
      action: 'send_email',
      emailTemplate: 'trial_day7_checkin',
      triggerDay: 7
    },
    { 
      from: 'trial_engaged', 
      to: 'trial_expiring', 
      name: 'approaching_end',
      action: 'send_email',
      emailTemplate: 'trial_day21_decision',
      triggerDay: 21
    },
    
    // Conversion paths
    { from: 'trial_active', to: 'trial_converted', name: 'convert' },
    { from: 'trial_engaged', to: 'trial_converted', name: 'convert' },
    { from: 'trial_expiring', to: 'trial_converted', name: 'convert' },
    
    // Expiry paths
    { 
      from: 'trial_expiring', 
      to: 'trial_expired', 
      name: 'expire',
      action: 'disable_service'
    },
    
    // Cancellation (from any active state)
    { from: 'trial_active', to: 'trial_cancelled', name: 'cancel' },
    { from: 'trial_engaged', to: 'trial_cancelled', name: 'cancel' },
    { from: 'trial_expiring', to: 'trial_cancelled', name: 'cancel' },
  ]
};

export function getNextStates(current: TrialWorkflowState, serviceType?: string): TrialWorkflowState[] {
  console.log(`[MICROSERVICE WORKFLOW] getNextStates called with current: "${current}", serviceType: "${serviceType}"`);
  
  let transitions = trialWorkflowDefinition.transitions.filter(t => t.from === current);
  console.log(`[MICROSERVICE WORKFLOW] Found ${transitions.length} transitions for current state "${current}":`, transitions.map(t => `${t.from} -> ${t.to}`));
  
  // For simplicity, we only support fiber trials now
  // No filtering needed - all transitions are fiber-related
  
  const result = transitions.map(t => t.to);
  console.log(`[MICROSERVICE WORKFLOW] Final result:`, result);
  
  // If no transitions found, provide fallback based on current state
  if (result.length === 0) {
    console.log(`[MICROSERVICE WORKFLOW] No transitions found, providing fallback for state: ${current}`);
    switch (current) {
      case 'trial_order_created':
        return ['trial_fno_provisioning', 'trial_cancelled'];
      case 'trial_fno_provisioning':
        return ['trial_installation_pending', 'trial_cancelled'];
      case 'trial_installation_pending':
        return ['trial_installation_scheduled', 'trial_cancelled'];
      case 'trial_installation_scheduled':
        return ['trial_active', 'trial_cancelled'];
      case 'trial_active':
        return ['trial_engaged', 'trial_converted', 'trial_cancelled'];
      case 'trial_engaged':
        return ['trial_expiring', 'trial_converted', 'trial_cancelled'];
      case 'trial_expiring':
        return ['trial_converted', 'trial_cancelled'];
      default:
        return ['trial_converted', 'trial_cancelled'];
    }
  }
  
  return result;
}

export function getTransition(from: TrialWorkflowState, to: TrialWorkflowState): TrialWorkflowTransition | null {
  return trialWorkflowDefinition.transitions.find(
    t => t.from === from && t.to === to
  ) || null;
}

export function getAutomatedTransitions(daysSinceStart: number): TrialWorkflowTransition[] {
  return trialWorkflowDefinition.transitions.filter(
    t => t.triggerDay === daysSinceStart
  );
}

export function canTransition(from: TrialWorkflowState, to: TrialWorkflowState): boolean {
  return trialWorkflowDefinition.transitions.some(
    t => t.from === from && t.to === to
  );
}

export function suggestNextState(current: TrialWorkflowState): TrialWorkflowState | null {
  const next = getNextStates(current);
  return next.length > 0 ? next[0] : null;
}

// Get email campaigns that should trigger at specific days
export const emailCampaignSchedule = [
  { day: 0, template: 'trial_order_created', state: 'trial_order_created' },
  { day: 0, template: 'trial_activated', state: 'trial_active' }, // On activation
  { day: 7, template: 'trial_day7_checkin', fromState: 'trial_active', toState: 'trial_engaged' },
  { day: 14, template: 'trial_day14_value', state: 'trial_engaged' },
  { day: 21, template: 'trial_day21_decision', fromState: 'trial_engaged', toState: 'trial_expiring' },
  { day: 28, template: 'trial_day28_final', state: 'trial_expiring' },
] as const;