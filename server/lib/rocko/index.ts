import type { PipelineId } from "./shared/events";
import type { ChatPipeline } from "./shared/types";

function envFlag(name: string): boolean {
  const value = (process.env[name] ?? "").trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(value);
}

export function selectedPipelineId(): PipelineId {
  const value = (process.env.ROCKO_PIPELINE ?? "").trim().toLowerCase();
  if (value === "v4") return "v4";
  if (value === "v3") return "v3";
  if (value === "v7.5" || value === "v75" || value === "v7-5") return "v7.5";
  if (value === "v8" || value === "v8.0") return "v8";
  if (value === "v8.5" || value === "v85" || value === "v8-5") return "v8.5";
  if (value === "v12" || value === "v12.0") return "v12";
  if (value === "v13" || value === "v13.0") return "v13";
  if (value === "v14" || value === "v14.0") return "v14";
  if (value === "v14.5" || value === "v14.5.0" || value === "v145" || value === "v14-5") return "v14.5";
  if (value === "v15" || value === "v15.0") return "v15";
  if (value === "v16" || value === "v16.0") return "v16";
  if (value === "rockbot" || value === "v17" || value === "v17.0" || value === "robot") return "rockbot";
  if (value === "v11" || value === "v11.0") return "v11";
  if (value === "v11.5" || value === "v115" || value === "v11-5") return "v11";
  if (value === "v10" || value === "v10.0") return "v10";
  if (value === "v9.5" || value === "v95" || value === "v9-5") return "v9";
  if (value === "v9" || value === "v9.0") return "v9";
  if (value === "v7") return "v7";
  if (value === "v6") return "v6";
  if ((value === "v1" || value === "v2") && envFlag("ROCKO_ALLOW_LEGACY")) {
    return value;
  }
  if (value === "v5") {
    console.warn("[rocko] v5 is retired; using v6");
  }
  return "rockbot";
}

export function getChatPipeline(id: PipelineId): ChatPipeline {
  if (id === "v1") {
    return {
      id: "v1",
      run: async (input, context) => {
        const { runV1Pipeline } = await import("./v1/pipeline");
        return runV1Pipeline(input, context);
      },
    };
  }
  if (id === "v2") {
    return {
      id: "v2",
      run: async (input, context) => {
        const { runV2Pipeline } = await import("./v2/pipeline");
        return runV2Pipeline(input, context);
      },
    };
  }
  if (id === "v3") {
    return {
      id: "v3",
      run: async (input, context) => {
        const { runV3Pipeline } = await import("./v3/pipeline");
        return runV3Pipeline(input, context);
      },
    };
  }
  if (id === "v4") {
    return {
      id: "v4",
      run: async (input, context) => {
        const { runV4Pipeline } = await import("./v4/kernel");
        return runV4Pipeline(input, context);
      },
    };
  }
  if (id === "v7.5") {
    return {
      id: "v7.5",
      run: async (input, context) => {
        const { runV75Pipeline } = await import("./v7_5/kernel");
        return runV75Pipeline(input, context);
      },
    };
  }
  if (id === "v8") {
    return {
      id: "v8",
      run: async (input, context) => {
        const { runV8Pipeline } = await import("./v8/kernel");
        return runV8Pipeline(input, context);
      },
    };
  }
  if (id === "v8.5") {
    return {
      id: "v8.5",
      run: async (input, context) => {
        const { runV85Pipeline } = await import("./v8_5/kernel");
        return runV85Pipeline(input, context);
      },
    };
  }
  if (id === "v12") {
    return {
      id: "v12",
      run: async (input, context) => {
        const { runV12Pipeline } = await import("./v12/kernel");
        return runV12Pipeline(input, context);
      },
    };
  }
  if (id === "v13") {
    return {
      id: "v13",
      run: async (input, context) => {
        const { runV13Pipeline } = await import("./v13/kernel");
        return runV13Pipeline(input, context);
      },
    };
  }
  if (id === "v14") {
    return {
      id: "v14",
      run: async (input, context) => {
        const { runV14Pipeline } = await import("./v14/kernel");
        return runV14Pipeline(input, context);
      },
    };
  }
  if (id === "v14.5") {
    return {
      id: "v14.5",
      run: async (input, context) => {
        const { runV14_5Pipeline } = await import("./v14_5/kernel");
        return runV14_5Pipeline(input, context);
      },
    };
  }
  if (id === "v15") {
    return {
      id: "v15",
      run: async (input, context) => {
        const { runV15Pipeline } = await import("./v15/kernel");
        return runV15Pipeline(input, context);
      },
    };
  }
  if (id === "rockbot") {
    return {
      id: "rockbot",
      run: async (input, context) => {
        const { runRockbotPipeline } = await import("./rockbot/pipeline");
        return runRockbotPipeline(input, context);
      },
    };
  }
  if (id === "v16") {
    return {
      id: "v16",
      run: async (input, context) => {
        const { runV16Pipeline } = await import("./v16/kernel");
        return runV16Pipeline(input, {
          ...context,
          write: (event) =>
            context.write(event as unknown as Parameters<typeof context.write>[0]),
        });
      },
    };
  }
  if (id === "v11") {
    return {
      id: "v11",
      run: async (input, context) => {
        const { runV11Pipeline } = await import("./v11/kernel");
        return runV11Pipeline(input, context);
      },
    };
  }
  if (id === "v10") {
    return {
      id: "v10",
      run: async (input, context) => {
        const { runV10Pipeline } = await import("./v10/kernel");
        return runV10Pipeline(input, context);
      },
    };
  }
  if (id === "v9") {
    return {
      id: "v9",
      run: async (input, context) => {
        const { runV9Pipeline } = await import("./v9/kernel");
        return runV9Pipeline(input, context);
      },
    };
  }
  if (id === "v7") {
    return {
      id: "v7",
      run: async (input, context) => {
        const { runV7Pipeline } = await import("./v7/kernel");
        return runV7Pipeline(input, context);
      },
    };
  }
  return {
    id: "v6",
    run: async (input, context) => {
      const { runV6Pipeline } = await import("./v6/kernel");
      return runV6Pipeline(input, context);
    },
  };
}
