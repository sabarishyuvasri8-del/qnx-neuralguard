#ifndef NEURALGUARD_PERIODIC_WORKLOAD_H
#define NEURALGUARD_PERIODIC_WORKLOAD_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    char task_name[64];
    uint64_t period_ns;
    uint64_t relative_deadline_ns;
    uint64_t execution_budget_ns;
    uint64_t base_work_ns;
    uint64_t overrun_work_ns;
    uint64_t overrun_after_activation; /* 0 = disabled */
    uint64_t iterations;               /* 0 = run until stopped */
} ng_workload_config_t;

/* Runs one busy-wait / monotonic-timed test work interval (TEST WORKLOAD ONLY). */
void ng_test_workload_busy_spin_ns(uint64_t duration_ns);

#ifdef __cplusplus
}
#endif

#endif /* NEURALGUARD_PERIODIC_WORKLOAD_H */
