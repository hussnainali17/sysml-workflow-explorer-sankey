package DeliveryDemo {
    import ExternalCatalog::*;
    import ScalarValues::*;

    item def Parcel;
    action def Scan { in item parcel : Parcel; out label : String; }

    action def DeliverParcel {
        in item order : Parcel;
        out receipt : String;

        action intake {
            in item order : Parcel;
            out item parcel : Parcel;
            action verify { out ok : Boolean; }
        }
        action scanner : Scan;
        decide route;
        action express { in item parcel : Parcel; out item delivered : Parcel; }
        action standard { in item parcel : Parcel; out item delivered : Parcel; }
        action notify { in item delivered : Parcel; out receipt : String; }
        action audit { in token : Missing; }

        first start then intake;
        then route;
        if priority > 1 then express;
        else standard;
        first express then notify;
        first standard then notify;
        first notify then done;
        first notify then archive;

        flow o1 from order to intake.order;
        flow o2 from intake.parcel to scanner.parcel;
        flow o3 from scanner.label to audit.token;
        flow o4 from intake.parcel to express.parcel;
        flow o5 from intake.parcel to standard.parcel;
        flow of Parcel from express.delivered to notify.delivered;
        flow o7 from standard.delivered to notify.delivered;
        flow o8 from notify.receipt to receipt;
        flow o9 from intake.verify.ok to ghostSensor.in1;
    }
}
