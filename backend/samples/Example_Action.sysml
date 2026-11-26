package FlightControlSystem {
    private import ScalarValues::*;
    private import Time::*;

    action def SensorReadAction { 
        in command : Real; 
        out redundancyStatus : Integer; 
    }

    action def ControlComputeAction {
        in status : Integer;
        out command : Real;
    }

    action def FaultHandleAction {
        out mode : String;
    }

    action def ActuatorDriveAction {
        in command : Real;
        out position : Real;
    }

    action def ExecuteFlightLoop {
        
        first start;

        then action readSensors : SensorReadAction {
            out redundancyStatus : Integer;
        }

        then decide;
        if readSensors.redundancyStatus >= 1 then computeControl;
        if readSensors.redundancyStatus < 1 then handleFault;

        action computeControl : ControlComputeAction {
            in status = readSensors.redundancyStatus;
        }
        then mergePaths;

        action handleFault : FaultHandleAction;
        then mergePaths;

        merge mergePaths;

        then action driveSurfaces : ActuatorDriveAction {
            in command = computeControl.command;
        }
        then done;
    }
}