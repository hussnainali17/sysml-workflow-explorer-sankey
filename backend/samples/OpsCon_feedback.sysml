action def 'Inspect_aircraftAutomatically' {
    action 'selectMission'{
        out missionCmd;
    }
    action 'ExecuteMission'{
        in missionCmd;
        out onCmd;
    }
    action 'environmentalConditions'{
        out air;
        out darg_lift;
        out light;
    }
    action 'aircraft_inParking'{
        out aircraftView;
    }
    action 'flyAutomatically'{
        in onCmd;
        in missionCmd;
        in obstaclePosition;
        in depthEstimation;
        in air;
        in darg_lift;
        out flightData;
        out thrust;
    }
    action 'operateVAV'{
        out pilotCmd;
        out cameraCmd;
    }
    action 'executePilotCmds'{
        in pilotCmd;
        out missionCmd;
    }
    action 'displaceAir'{
        in thrust;
    }
    action 'Obstacles'{
        out obstaclePosition;
    }
    action 'controlCameraOrientation'{
        in cameraCmd;
        out cameraCtrCmd;
    }
    action 'inspectAircraftExternalSurface'{
        in cameraCtrCmd;
        in aircraftView;
        in light;
        out depthEstimation;
        out aircraftVisualData;
    }
    action 'monitorMissionProgress'{
        in flightData;
        in aircraftVisualData;
        out missionStatus;
        out inspectionData;
    }
    action 'displayMissionStatus'{
        in missionStatus;
        out missionStatusView;
    }
    action 'provideInspectionResults'{
        in inspectionData;
        out inspectionResults;
    }
    action 'UAVposition_Monitoring'{
        in missionStatusView;
    }
    action 'storeInspectionResults'{
        in inspectionResults;  
    }

    fork fork2;
    fork fork3;
    merge merge1;


    first start then fork2;
    first fork2 then 'selectMission';
    first fork2 then 'environmentalConditions';
    first fork2 then 'aircraft_inParking';
    flow loopback from 'flyAutomatically' .flightData to 'ExecuteMission' .missionCmd;
    flow flow1 from 'selectMission' .missionCmd to 'ExecuteMission' .missionCmd;
    flow flowcmd from 'ExecuteMission' .onCmd to 'flyAutomatically' .onCmd;
    flow flow2 from 'environmentalConditions' .air to 'flyAutomatically' .air;
    first 'selectMission' then fork3;
    first fork3 then merge1;
    first merge1 then 'operateVAV';
    flow flow3 from 'operateVAV' .pilotCmd to 'executePilotCmds' .pilotCmd;
    flow flow4 from 'executePilotCmds' .missionCmd to 'flyAutomatically' .missionCmd;
    flow flow5 from 'environmentalConditions' .darg_lift to 'flyAutomatically' .darg_lift;
    flow flow6 from 'flyAutomatically' .thrust to 'displaceAir' .thrust;
    flow flow7 from 'Obstacles' .obstaclePosition to 'flyAutomatically' .obstaclePosition;
    first fork3 then 'Obstacles';
    flow flow8 from 'operateVAV' .cameraCmd to 'controlCameraOrientation' .cameraCmd;
    flow flow9 from 'controlCameraOrientation' . cameraCtrCmd to 'inspectAircraftExternalSurface' .cameraCtrCmd;
    flow flow10 from 'aircraft_inParking' .aircraftView to 'inspectAircraftExternalSurface' .aircraftView;
    flow flow11 from 'environmentalConditions' .light to 'inspectAircraftExternalSurface' .light;
    flow flow12 from 'inspectAircraftExternalSurface' .depthEstimation to 'flyAutomatically' .depthEstimation;
    flow flow13 from 'flyAutomatically' .flightData to 'monitorMissionProgress' .flightData;
    flow flow14 from 'inspectAircraftExternalSurface' . aircraftVisualData to 'monitorMissionProgress' .aircraftVisualData;
    flow flow15 from 'monitorMissionProgress' .missionStatus to 'displayMissionStatus' .missionStatus;
    flow flow16 from 'monitorMissionProgress' .inspectionData to 'provideInspectionResults' .inspectionData;
    flow flow17 from 'displayMissionStatus' .missionStatusView to 'UAVposition_Monitoring' .missionStatusView;
    first 'UAVposition_Monitoring' then merge1;
    flow flow18 from 'provideInspectionResults' .inspectionResults to 'storeInspectionResults' .inspectionResults;
    first 'storeInspectionResults' then done;
    




    


   









}