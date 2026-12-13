#ifndef NEURALGUARD_AGENT_H
#define NEURALGUARD_AGENT_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define NG_SCHEMA_VERSION "1.0"
#define NG_MAX_FRAME_BYTES 4096
#define NG_RING_CAPACITY 256
#define NG_MAX_ID_LEN 64

typedef enum {
    NG_EVT_TASK_ACTIVATION = 0,
    NG_EVT_DEADLINE_VIOLATION,
    NG_EVT_EXECUTION_OVERRUN,
    NG_EVT_CPU_SAMPLE,
    NG_EVT_MEMORY_SAMPLE,
    NG_EVT_AGENT_HEARTBEAT,
    NG_EVT_AGENT_ERROR
} ng_event_type_t;

typedef struct {
    uint64_t activation_id;
    uint64_t release_ns;
    uint64_t start_ns;
    uint64_t completion_ns;
    uint64_t period_ns;
    uint64_t nominal_release_ns;
    uint64_t relative_deadline_ns;
    uint64_t execution_budget_ns;
    int64_t cpu_time_ns; /* -1 when unavailable */
    int32_t priority;    /* -1 when unavailable */
    char sched_policy[24];
    char task_name[NG_MAX_ID_LEN];
    int32_t pid;
    int32_t tid;
} ng_activation_input_t;

typedef struct {
    bool valid;
    uint64_t scheduling_latency_ns;
    uint64_t execution_duration_ns;
    uint64_t response_time_ns;
    int64_t release_jitter_ns;
    int64_t slack_ns;
    bool deadline_met;
    uint64_t deadline_overrun_ns;
    bool execution_overrun;
    uint64_t execution_budget_overrun_ns;
    uint32_t consecutive_misses;
} ng_deadline_eval_t;

typedef struct {
    uint64_t total_activations;
    uint64_t invalid_clock_samples;
    uint64_t missed_deadlines;
    uint64_t execution_overruns;
    uint32_t current_consecutive_misses;
    uint32_t max_consecutive_misses;
    uint64_t max_execution_ns;
    double avg_execution_ns;
    double m2_execution;
    uint64_t nominal_origin_ns;
    uint64_t first_activation_id;
    bool origin_set;
} ng_deadline_tracker_t;

/* Bounded fixed-capacity EventRecorder ring buffer (zero heap alloc after init). */
typedef struct {
    char frames[NG_RING_CAPACITY][NG_MAX_FRAME_BYTES];
    size_t head;
    size_t tail;
    size_t count;
    uint64_t total_pushed;
    uint64_t total_dropped;
} ng_event_recorder_t;

typedef struct {
    char host[128];
    uint16_t port;
    char source_id[NG_MAX_ID_LEN];
    char auth_token[128];
    uint32_t send_timeout_ms;
    int sock_fd;
    uint64_t frames_sent;
    uint64_t send_errors;
} ng_telemetry_exporter_t;

/* EventRecorder API */
void ng_recorder_init(ng_event_recorder_t *rec);
bool ng_recorder_push(ng_event_recorder_t *rec, const char *ndjson_line);
bool ng_recorder_pop(ng_event_recorder_t *rec, char *out_buf, size_t out_size);
size_t ng_recorder_occupancy(const ng_event_recorder_t *rec);

/* ExecutionTimeMonitor & DeadlineMonitor API */
uint64_t ng_monotonic_now_ns(void);
int64_t ng_thread_cputime_now_ns(void); /* Returns -1 if unavailable */
void ng_deadline_tracker_init(ng_deadline_tracker_t *tracker);
ng_deadline_eval_t ng_deadline_evaluate(
    ng_deadline_tracker_t *tracker,
    const ng_activation_input_t *input
);

/* JSON Serialization (strictly sets source_kind = "qnx_target" on QNX builds) */
int ng_format_activation_ndjson(
    char *out_buf,
    size_t out_size,
    const char *source_id,
    uint64_t seq_num,
    const ng_activation_input_t *input,
    const ng_deadline_eval_t *eval,
    bool is_qnx_target
);

/* TelemetryExporter API */
void ng_exporter_init(
    ng_telemetry_exporter_t *exp,
    const char *host,
    uint16_t port,
    const char *source_id,
    const char *auth_token
);
bool ng_exporter_connect(ng_telemetry_exporter_t *exp);
void ng_exporter_disconnect(ng_telemetry_exporter_t *exp);
size_t ng_exporter_flush(ng_telemetry_exporter_t *exp, ng_event_recorder_t *rec);

#ifdef __cplusplus
}
#endif

#endif /* NEURALGUARD_AGENT_H */
